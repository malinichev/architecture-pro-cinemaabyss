## Изучите [README.md](README.md) файл и структуру проекта.

## Задание 1

1. Спроектируйте to be архитектуру КиноБездны, разделив всю систему на отдельные домены и организовав интеграционное взаимодействие и единую точку вызова сервисов.
Результат представьте в виде контейнерной диаграммы в нотации С4.
Добавьте ссылку на файл в этот шаблон

### Решение

**Диаграмма контейнеров C4 (To-Be):** [SVG](./docs/c4/containers-to-be.svg) · [PNG](./docs/c4/containers-to-be.png) · [исходник C4-PlantUML](./docs/c4/containers-to-be.puml)

**Дополнительно:** [карта контекстов DDD (To-Be)](./docs/c4/context-map-to-be.svg) · [исходник](./docs/c4/context-map-to-be.puml)

![КиноБездна — контейнеры C4 (To-Be)](./docs/c4/containers-to-be.png)

**Домены.** Система разделена по бизнес-возможностям, а не по таблицам:

| Домен и сервис | Ответственность | Собственные данные |
| --- | --- | --- |
| Пользователи и доступ, `accounts-service` | Регистрация, вход, профиль, роли, выпуск JWT | Учётные записи, профили, роли |
| Каталог фильмов, `movies-service` | Метаданные фильмов, жанры, актёры, поиск, агрегированный рейтинг | Фильмы, жанры, актёры |
| Просмотр и пользовательская активность, `viewing-service` | Сессии просмотра, прогресс, история, оценки, отзывы, избранное | Сессии, прогресс, оценки, отзывы, избранное |
| Платежи и подписки, `billing-service` | Платежи, тарифы, подписки, скидки, продления | Платежи, подписки, тарифы, скидки |

Платежи, подписки и скидки оставлены в одном домене: платёж и состояние подписки меняются в одной локальной транзакции, поэтому между ними не нужна распределённая Saga. Для команды из пяти Go-разработчиков это четыре домена и периферийный шлюз — без дробления на сервис под каждую сущность. Рекомендательная система уже существует как внешняя и в наши домены не входит; `events-service` из задания 2 — учебный MVP, а не отдельный домен целевой архитектуры.

**Интеграция.**

- **Единая точка входа — `API Gateway`** (в заданиях 2–3 его роль выполняет `proxy-service`). Только он опубликован для клиентов: проверяет JWT, маршрутизирует запросы, применяет лимиты и агрегирует ответы под Web, Mobile и Smart TV. Напрямую к микросервисам клиенты не обращаются; отдельные BFF не выделял, чтобы не создавать альтернативных точек входа.
- **Синхронно по HTTP/REST** идут только запросы, где пользователь ждёт ответ: вход и профиль, каталог, просмотр и активность, платежи и подписки. `viewing-service` синхронно обращается к внешним источникам потоков и S3; `billing-service` — к платёжной системе; `API Gateway` запрашивает подборку у рекомендательной системы.
- **Асинхронно через Kafka** передаются доменные события. `movies-service` публикует `MovieCreated`/`MovieUpdated`; `viewing-service` — `ViewCompleted`, `MovieRated`, `FavoriteAdded`; `billing-service` — `PaymentSucceeded`/`PaymentFailed`, `SubscriptionActivated`/`SubscriptionExpired`. `viewing-service` получает события подписки, `movies-service` — оценки для агрегированного рейтинга, рекомендательная система — события для подборок.
- **У каждого домена своя PostgreSQL и только он ей владеет.** Другие сервисы не читают чужие таблицы: данные приходят через API или события. Для публикации событий без потери применяется transactional outbox, потребители идемпотентны.
- **Внешние системы изолированы адаптерами (Anti-Corruption Layer)**: рекомендации, платёжная система, онлайн-кинотеатры и S3 не проникают своими моделями в домены.

**Переход.** На время Strangler Fig `API Gateway` по feature flag направляет ещё не извлечённые запросы в монолит, а новые — в соответствующие сервисы. После переноса домена трафик в монолит по нему отключается; чтения из общей базы монолита у новых сервисов нет. Целевая среда развёртывания — Kubernetes; Ingress, Helm и Istio относятся к инфраструктурному уровню и показаны в следующих заданиях, а не на диаграмме доменных контейнеров.


## Задание 2

### 1. Proxy
Команда КиноБездны уже выделила сервис метаданных о фильмах movies и вам необходимо реализовать бесшовный переход с применением паттерна Strangler Fig в части реализации прокси-сервиса (API Gateway), с помощью которого можно будет постепенно переключать траффик, используя фиче-флаг.


Реализуйте сервис на любом языке программирования в ./src/microservices/proxy.
Конфигурация для запуска сервиса через docker-compose уже добавлена
```yaml
  proxy-service:
    build:
      context: ./src/microservices/proxy
      dockerfile: Dockerfile
    container_name: cinemaabyss-proxy-service
    depends_on:
      - monolith
      - movies-service
      - events-service
    ports:
      - "8000:8000"
    environment:
      PORT: 8000
      MONOLITH_URL: http://monolith:8080
      #монолит
      MOVIES_SERVICE_URL: http://movies-service:8081 #сервис movies
      EVENTS_SERVICE_URL: http://events-service:8082 
      GRADUAL_MIGRATION: "true" # вкл/выкл простого фиче-флага
      MOVIES_MIGRATION_PERCENT: "50" # процент миграции
    networks:
      - cinemaabyss-network
```

- После реализации запустите postman тесты - они все должны быть зеленые.
- Отправьте запросы к API Gateway:
   ```bash
   curl http://localhost:8000/api/movies
   ```
- Протестируйте постепенный переход, изменив переменную окружения MOVIES_MIGRATION_PERCENT в файле docker-compose.yml.

### 2. Kafka
 Вам как архитектуру нужно также проверить гипотезу насколько просто реализовать применение Kafka в данной архитектуре.

Для этого нужно сделать MVP сервис events, который будет при вызове API создавать и сам же читать сообщения в топике Kafka.

    - Разработайте сервис на любом языке программирования с consumer'ами и producer'ами.
    - Реализуйте простой API, при вызове которого будут создаваться события User/Payment/Movie и обрабатываться внутри сервиса с записью в лог
    - Добавьте в docker-compose новый сервис, kafka там уже есть

Необходимые тесты для проверки этого API вызываются при запуске npm run test:local из папки tests/postman 
Приложите скриншот тестов и скриншот состояния топиков Kafka http://localhost:8090 

### Решение

**Proxy Service.** Реализован на NestJS и TypeScript в [src/microservices/proxy](./src/microservices/proxy/src/main.ts). [ProxyMiddleware](./src/microservices/proxy/src/proxy.middleware.ts) использует `http-proxy-middleware`, а [ProxyService](./src/microservices/proxy/src/proxy.service.ts) выбирает бэкенд по feature flag:

- `/health` — health check самого прокси;
- `/api/movies` и вложенные маршруты (кроме `/api/movies/health`) — в зависимости от feature flag;
- `/api/movies/health` — всегда в `movies-service`;
- `/api/events/*` — в `events-service`;
- остальные запросы — в монолит, пока соответствующий домен не извлечён.

Прокси сохраняет метод, путь, query-параметры, тело запроса и ответ бэкенда; при недоступном бэкенде возвращает `502` в JSON. При `GRADUAL_MIGRATION=true` доля запросов задаётся `MOVIES_MIGRATION_PERCENT` (распределение равномерное и детерминированное). При `GRADUAL_MIGRATION=false` домен полностью переключён на `movies-service` — это состояние «миграция завершена», как описано в README. Проверено: при 50% из 10 запросов 5 ушли в монолит и 5 в новый сервис; при 100% все запросы ушли в `movies-service`.

**Events Service.** Реализован на NestJS и TypeScript в [src/microservices/events](./src/microservices/events/src/main.ts). DTO проверяются через `class-validator`, события публикуются через KafkaJS. `POST /api/events/movie`, `/api/events/user`, `/api/events/payment` валидируют входной JSON, формируют конверт события (`id`, `type`, `timestamp`, `payload`), публикуют его в соответствующий топик (`movie-events`, `user-events`, `payment-events`) и возвращают `201` с `partition`, `offset` и событием. `GET /api/events/health` возвращает `{"status":true}`. Consumer group `cinemaabyss-events-service` читает все три топика и пишет в лог сервиса `topic`, `partition`, `offset`, `id`, `type` и `payload` каждого сообщения. Пример:

```text
event consumed: topic=movie-events partition=0 offset=4 id=93393714-6bfe-4783-ad98-2d4f27b6d38e type=movie payload={"id":"...","type":"movie",...}
```

**Проверка.** `npm run test:local` из `tests/postman`: **22 запроса, 42 проверки, 0 ошибок**. Скриншот отчёта Newman и скриншот Kafka UI после нескольких прогонов тестов:

![Результаты Postman-тестов](./docs/screenshots/task2-postman-results.png)

![Топики Kafka после отправки событий](./docs/screenshots/task2-kafka-topics.png)

В каждом топике по 5 сообщений, потому что Postman-набор запускался несколько раз; каждый запуск создаёт по одному событию каждого типа.

Тесты сервисов на Jest + Supertest: [proxy.e2e.spec.ts](./src/microservices/proxy/test/proxy.e2e.spec.ts) и [events.e2e.spec.ts](./src/microservices/events/test/events.e2e.spec.ts). Оба сервиса уже были объявлены в `docker-compose.yml`, поэтому менять его не потребовалось.


## Задание 3

Команда начала переезд в Kubernetes для лучшего масштабирования и повышения надежности. 
Вам, как архитектору осталось самое сложное:
 - реализовать CI/CD для сборки прокси сервиса
 - реализовать необходимые конфигурационные файлы для переключения трафика.


### CI/CD

 В папке .github/worflows доработайте деплой новых сервисов proxy и events в docker-build-push.yml , чтобы api-tests при сборке отрабатывали корректно при отправке коммита в вашу новую ветку.

Нужно доработать 
```yaml
on:
  push:
    branches: [ main ]
    paths:
      - 'src/**'
      - '.github/workflows/docker-build-push.yml'
  release:
    types: [published]
```
и добавить необходимые шаги в блок
```yaml
jobs:
  build-and-push:
    runs-on: ubuntu-latest
    permissions:
      contents: read
      packages: write

    steps:
      - name: Checkout repository
        uses: actions/checkout@v3

      - name: Set up Docker Buildx
        uses: docker/setup-buildx-action@v2

      - name: Log in to the Container registry
        uses: docker/login-action@v2
        with:
          registry: ${{ env.REGISTRY }}
          username: ${{ github.actor }}
          password: ${{ secrets.GITHUB_TOKEN }}

```
Как только сборка отработает и в github registry появятся ваши образы, можно переходить к блоку настройки Kubernetes
Успешным результатом данного шага является "зеленая" сборка и "зеленые" тесты


### Proxy в Kubernetes

#### Шаг 1
Для деплоя в kubernetes необходимо залогиниться в docker registry Github'а.
1. Создайте Personal Access Token (PAT) https://github.com/settings/tokens . Создавайте class с правом read:packages
2. В src/kubernetes/*.yaml (event-service, monolith, movies-service и proxy-service)  отредактируйте путь до ваших образов 
```bash
 spec:
      containers:
      - name: events-service
        image: ghcr.io/ваш логин/имя репозитория/events-service:latest
```
3. Добавьте в секрет src/kubernetes/dockerconfigsecret.yaml в поле
```bash
 .dockerconfigjson: значение в base64 файла ~/.docker/config.json
```

4. Если в ~/.docker/config.json нет значения для аутентификации
```json
{
        "auths": {
                "ghcr.io": {
                       тут пусто
                }
        }
}
```
то выполните 

и добавьте

```json 
 "auth": "имя пользователя:токен в base64"
```

Чтобы получить значение в base64 можно выполнить команду
```bash
 echo -n ваш_логин:ваш_токен | base64
```

После заполнения config.json, также прогоните содержимое через base64

```bash
cat .docker/config.json | base64
```

и полученное значение добавляем в

```bash
 .dockerconfigjson: значение в base64 файла ~/.docker/config.json
```

#### Шаг 2

  Доработайте src/kubernetes/event-service.yaml и src/kubernetes/proxy-service.yaml

  - Необходимо создать Deployment и Service 
  - Доработайте ingress.yaml, чтобы можно было с помощью тестов проверить создание событий
  - Выполните дальшейшие шаги для поднятия кластера:

  1. Создайте namespace:
  ```bash
  kubectl apply -f src/kubernetes/namespace.yaml
  ```
  2. Создайте секреты и переменные
  ```bash
  kubectl apply -f src/kubernetes/configmap.yaml
  kubectl apply -f src/kubernetes/secret.yaml
  kubectl apply -f src/kubernetes/dockerconfigsecret.yaml
  kubectl apply -f src/kubernetes/postgres-init-configmap.yaml
  ```

  3. Разверните базу данных:
  ```bash
  kubectl apply -f src/kubernetes/postgres.yaml
  ```

  На этом этапе если вызвать команду
  ```bash
  kubectl -n cinemaabyss get pod
  ```
  Вы увидите

  NAME         READY   STATUS    
  postgres-0   1/1     Running   

  4. Разверните Kafka:
  ```bash
  kubectl apply -f src/kubernetes/kafka/kafka.yaml
  ```

  Проверьте, теперь должно быть запущено 3 пода, если что-то не так, то посмотрите логи
  ```bash
  kubectl -n cinemaabyss logs имя_пода (например - kafka-0)
  ```

  5. Разверните монолит:
  ```bash
  kubectl apply -f src/kubernetes/monolith.yaml
  ```
  6. Разверните микросервисы:
  ```bash
  kubectl apply -f src/kubernetes/movies-service.yaml
  kubectl apply -f src/kubernetes/events-service.yaml
  ```
  7. Разверните прокси-сервис:
  ```bash
  kubectl apply -f src/kubernetes/proxy-service.yaml
  ```

  После запуска и поднятия подов вывод команды 
  ```bash
  kubectl -n cinemaabyss get pod
  ```

  Будет наподобие такого

  NAME                              READY   STATUS    

  events-service-7587c6dfd5-6whzx   1/1     Running  

  kafka-0                           1/1     Running   

  monolith-8476598495-wmtmw         1/1     Running  

  movies-service-6d5697c584-4qfqs   1/1     Running  

  postgres-0                        1/1     Running  

  proxy-service-577d6c549b-6qfcv    1/1     Running  

  zookeeper-0                       1/1     Running 

  8. Добавим ingress

  - добавьте аддон
  ```bash
  minikube addons enable ingress
  ```
  ```bash
  kubectl apply -f src/kubernetes/ingress.yaml
  ```
  9. Добавьте в /etc/hosts
  127.0.0.1 cinemaabyss.example.com

  10. Вызовите
  ```bash
  minikube tunnel
  ```
  11. Вызовите https://cinemaabyss.example.com/api/movies
  Вы должны увидеть вывод списка фильмов
  Можно поэкспериментировать со значением   MOVIES_MIGRATION_PERCENT в src/kubernetes/configmap.yaml и убедится, что вызовы movies уходят полностью в новый сервис

  12. Запустите тесты из папки tests/postman
  ```bash
   npm run test:kubernetes
  ```
  Часть тестов с health-чек упадет, но создание событий отработает.
  Откройте логи event-service и сделайте скриншот обработки событий

#### Шаг 3
Добавьте сюда скриншота вывода при вызове https://cinemaabyss.example.com/api/movies и  скриншот вывода event-service после вызова тестов.

### Результаты выполнения задания 3

#### Что изменено

- Восстановлен отсутствовавший `.github/workflows/docker-build-push.yml`.
- Заполнены `src/kubernetes/proxy-service.yaml` и `src/kubernetes/events-service.yaml`: в каждом файле теперь есть `Deployment` и `Service`.
- Исправлены `src/kubernetes/ingress.yaml` и `src/kubernetes/configmap.yaml`.
- В `src/kubernetes/monolith.yaml`, `src/kubernetes/movies-service.yaml`, а также в новых манифестах proxy и events-service образы указывают на GHCR владельца репозитория `malinichev`: `ghcr.io/malinichev/architecture-pro-cinemaabyss/<service>:latest`.
- `src/kubernetes/dockerconfigsecret.yaml` приведён к типу `kubernetes.io/dockerconfigjson`, но содержит только безопасную заготовку `e30=` (base64 от `{}`), а не настоящий токен. Порядок безопасного заполнения описан ниже.
- Добавлены инфраструктурные проверки `tests/infrastructure/test_task3_manifests.py`.

#### CI/CD

`.github/workflows/docker-build-push.yml` — это описание автоматического конвейера (workflow) для GitHub Actions. Он запускается при push в ветку `cinema`, при изменении `src/**`, `tests/postman/**`, `docker-compose.yml` или самого workflow, а также при опубликованном release и вручную через `workflow_dispatch`.

В workflow две независимые задачи (job):

1. `build-and-push` собирает четыре образа: `monolith`, `movies-service`, `events-service`, `proxy-service`. Для каждого сервиса указан свой каталог сборки. Матрица (matrix) — это способ запустить одни и те же шаги для нескольких сервисов, не копируя их четыре раза. Вход в GHCR выполняется через `GITHUB_TOKEN`, у задачи есть разрешение `packages: write`. Образы собираются для `linux/amd64` и `linux/arm64`, получают теги ветки, короткого SHA, semver и `latest`. Имя образа — `ghcr.io/${{ github.repository }}/<service>`.
2. `api-tests` поднимает весь стек через `docker compose up -d --build`, ждёт готовность PostgreSQL по TCP, после чего запускает `monolith` и `movies-service`, затем ждёт Kafka и перезапускает `events-service`. Только после этого проверяются HTTP-ответы сервисов, устанавливаются зависимости через `npm ci` и запускается `npm run test:local`. При ошибке выводятся логи контейнеров, а `docker compose down --remove-orphans` запускается всегда, даже после падения.

**Фактический статус GitHub Actions.** Первый run [51588244956](https://github.com/malinichev/architecture-pro-cinemaabyss/actions/runs/51588244956) завершился ошибкой только в job `API tests (Docker Compose)`: все четыре сборки и публикации образов прошли успешно. На чистом runner’е `monolith` и `movies-service` стартовали раньше PostgreSQL, получили `connection refused` и завершились; в `docker-compose.yml` у них нет автоматического перезапуска, поэтому HTTP-порт 8080 не поднялся.

Workflow исправлен: добавлены ожидание PostgreSQL по TCP, запуск `monolith`/`movies-service` после него, ожидание Kafka и перезапуск `events-service`. Actions обновлены на версии с runtime Node.js 24, тестовый Node.js — на 24. Это убирает предупреждения `Node.js 20 is deprecated`. Порядок запуска проверен локально: после остановки `monolith` и `movies-service` команды из workflow подняли их, `events-service` перезапустился, Newman снова дал 22 запроса и 42 проверки без ошибок. `actionlint` ошибок не нашёл.

Исправление подготовлено локальным коммитом, но ещё не отправлено в GitHub. Поэтому после него зелёный run пока не подтверждён, и ссылку на него нельзя добавлять как факт. Для повторного запуска:

```bash
git push origin cinema
gh run list --branch cinema --workflow docker-build-push.yml --limit 5
gh run watch <run-id>
gh run view <run-id> --web
```

После зелёного run нужно вставить его URL и скриншот в этот раздел. Если `gh run list` не показывает запуск, проверить, что push попал именно в `origin` (`git remote -v`), а не в upstream Практикума.

#### Proxy и Events в Kubernetes

Коротко о ресурсах: `Deployment` поддерживает нужное число pod’ов и обновляет их; `Service` даёт pod’ам стабильное внутреннее DNS-имя и порт; `Ingress` — единая входная точка по домену и пути; `ConfigMap` хранит несекретные переменные окружения; `Secret` — секреты. Readiness probe говорит Kubernetes, можно ли уже отправлять трафик в pod, а liveness probe — нужно ли перезапустить контейнер.

- `proxy-service`: Deployment с одним контейнером на порту `8000`, env `PORT=8000`, переменные из `cinemaabyss-config`, readiness/liveness на `/health`, Service с портом `80` и `targetPort: 8000`.
- `events-service`: Deployment на порту `8082`, env `PORT=8082`, `KAFKA_BROKERS` и остальные переменные из `cinemaabyss-config`, readiness/liveness на `/api/events/health`, Service `8082 → 8082`.
- `configmap.yaml`: добавлены `EVENTS_SERVICE_URL=http://events-service:8082` и `KAFKA_BROKERS=kafka:9092`. Уже имевшиеся `MONOLITH_URL`, `MOVIES_SERVICE_URL`, `GRADUAL_MIGRATION=true` и `MOVIES_MIGRATION_PERCENT=100` сохранены. При 100% proxy направляет `/api/movies` в `movies-service`.
- `ingress.yaml`: добавлены `ingressClassName: nginx`, TLS для `cinemaabyss.example.com` и маршруты `/api/movies`, `/api/users`, `/api/events`, `/health`, `/` — все в `proxy-service:80`. Один вход через proxy нужен, чтобы именно proxy применял `MOVIES_MIGRATION_PERCENT`. `ssl-redirect: "false"` оставляет доступными и HTTP, и HTTPS. Для HTTPS используется сертификат ingress-контроллера; при проверке с самоподписанным сертификатом curl запускался с `-k`.

Про health-тесты: падение не является обязательным. Если Ingress отправит `/health` в сервис, у которого нет такого пути, проверка упадёт. В этой конфигурации `/health` ведёт в proxy, который отдаёт `200`; `/api/movies/health` proxy специально направляет в movies-service; `/api/events/health` — в events-service. Поэтому все health-проверки и весь набор API-тестов в этой конфигурации зелёные. Это проверено фактически, а не предположено.

#### Секрет для GHCR

`dockerconfigsecret.yaml` с `e30=` можно применить, но для скачивания приватных образов он не подходит: это пустой конфиг без логина. Создайте classic PAT с правом `read:packages` в GitHub и внесите его только в кластер, не в git:

```bash
printf 'GHCR read:packages PAT: '
read -rs GHCR_READ_TOKEN
printf '\n'
[ -n "$GHCR_READ_TOKEN" ] || { echo 'Токен пустой — Secret не изменён'; exit 1; }
kubectl create secret docker-registry dockerconfigjson \
  --namespace cinemaabyss --docker-server=ghcr.io \
  --docker-username=malinichev --docker-password="$GHCR_READ_TOKEN" \
  --dry-run=client -o yaml | kubectl apply -f -
unset GHCR_READ_TOKEN
```

Команда `read -rs` работает и в zsh, и в bash. Вариант `read -rsp '...'` в zsh не подходит: `-p` там означает coprocess, а не приглашение для ввода.

Это перезапишет Secret в кластере. Если нужно заполнить именно YAML-файл по инструкции задания, значение `.dockerconfigjson` можно получить из вывода `kubectl create secret ... --dry-run=client -o yaml`, но заполненный файл нельзя коммитить. После публикации образов применить обычные манифесты:

```bash
kubectl apply -f src/kubernetes/configmap.yaml
kubectl apply -f src/kubernetes/dockerconfigsecret.yaml
kubectl apply -f src/kubernetes/events-service.yaml
kubectl apply -f src/kubernetes/proxy-service.yaml
kubectl apply -f src/kubernetes/ingress.yaml
kubectl -n cinemaabyss rollout status deployment/proxy-service
kubectl -n cinemaabyss rollout status deployment/events-service
```

#### Фактические проверки

Установленные/использованные инструменты: Docker 27.5.1, `kubectl` v1.31.4, Git 2.33.0, `gh` 2.42.0, `minikube` v1.39.0, `helm` v4.3.3. Minikube и Helm отсутствовали и были установлены. Helm-чарты в этом задании не реализовывались — это задание 4; старые шаблоны в `src/kubernetes/helm/` намеренно не тронуты.

Локальные проверки:

```bash
python3 -m unittest discover -s tests/infrastructure -p 'test_*.py' -v
# Ran 10 tests ... OK

/tmp/cinemaabyss-tools/actionlint -color=false .github/workflows/docker-build-push.yml
# без вывода, код возврата 0

/tmp/cinemaabyss-tools/kubeconform -strict -summary -output text \
  src/kubernetes/namespace.yaml src/kubernetes/configmap.yaml \
  src/kubernetes/secret.yaml src/kubernetes/dockerconfigsecret.yaml \
  src/kubernetes/postgres-init-configmap.yaml src/kubernetes/postgres.yaml \
  src/kubernetes/kafka/kafka.yaml src/kubernetes/monolith.yaml \
  src/kubernetes/movies-service.yaml src/kubernetes/events-service.yaml \
  src/kubernetes/proxy-service.yaml src/kubernetes/ingress.yaml
# Summary: 22 resources found in 12 files - Valid: 22, Invalid: 0, Errors: 0, Skipped: 0

(cd tests/postman && npm run test:local)
# Total requests: 22, Failed requests: 0, Total assertions: 42, Failed assertions: 0

(cd src/microservices/proxy && npm test -- --runInBand)
# Test Suites: 2 passed, 2 total; Tests: 16 passed, 16 total

(cd src/microservices/events && npm test -- --runInBand)
# Test Suites: 1 passed, 1 total; Tests: 17 passed, 17 total
```

PNG ниже — визуализация фактического stdout команд (текст вывода не придумывался), а не снимок окна терминала или GitHub.

Локальный Newman против Docker Compose:

![Локальные API-тесты: 22 запроса и 42 проверки без ошибок](./docs/screenshots/task3-local-api-tests.png)

Реальный кластер:

```bash
minikube start --driver=docker --cpus=2 --memory=3072mb --disk-size=20g \
  --kubernetes-version=v1.31.4 --addons=ingress
kubectl apply -f src/kubernetes/namespace.yaml
kubectl apply -f src/kubernetes/configmap.yaml -f src/kubernetes/secret.yaml \
  -f src/kubernetes/dockerconfigsecret.yaml -f src/kubernetes/postgres-init-configmap.yaml
kubectl apply -f src/kubernetes/postgres.yaml
kubectl apply -f src/kubernetes/kafka/kafka.yaml
kubectl apply -f src/kubernetes/monolith.yaml -f src/kubernetes/movies-service.yaml \
  -f src/kubernetes/events-service.yaml -f src/kubernetes/proxy-service.yaml \
  -f src/kubernetes/ingress.yaml
kubectl -n cinemaabyss get pods
```

Все семь pod’ов стали `1/1 Running`: `events-service`, `kafka-0`, `monolith`, `movies-service`, `postgres-0`, `proxy-service`, `zookeeper-0`; все Deployment’ы и StatefulSet’ы — `1/1 READY`. В кластере проверялись образы, собранные локально под теми же GHCR-именами, с временной заменой `imagePullPolicy` на `IfNotPresent`, потому что настоящие GHCR-образы ещё не опубликованы, а безопасная заготовка Secret не содержит токена. В репозитории осталось `imagePullPolicy: Always`; это ограничение тестового запуска, а не итоговая настройка.

Для доступа без `minikube tunnel` (он требует пароль sudo) использован проброс портов ingress-контроллера `18080→80` и `18443→443` и `curl --resolve cinemaabyss.example.com:<port>:127.0.0.1`. HTTP и HTTPS вернули `200` для `/health`, `/api/movies`, `/api/users`, `/api/movies/health`, `/api/events/health`.

![HTTPS-ответ /api/movies через ingress и proxy](./docs/screenshots/task3-kubernetes-movies.png)

Полный набор API-тестов был запущен тем же `run-tests.js` и той же коллекцией через ingress. Newman не умеет `curl --resolve`, поэтому временно использовалось окружение с адресом локального reverse-proxy `127.0.0.1:18081`; proxy передавал запрос на ingress-контроллер с `Host: cinemaabyss.example.com`. После прогона временный файл удалён, в репозитории обходных адресов нет. Результат: **22 запроса, 42 проверки, 0 ошибок**.

![Kubernetes API-тесты через ingress: 22 запроса и 42 проверки без ошибок](./docs/screenshots/task3-kubernetes-api-tests.png)

Логи events-service после этого прогона (три события, по одному из каждого топика):

![Логи events-service с event consumed после API-тестов](./docs/screenshots/task3-events-service-logs.png)

В pod’е proxy проверены переменные `GRADUAL_MIGRATION=true`, `MOVIES_MIGRATION_PERCENT=100`, `EVENTS_SERVICE_URL=http://events-service:8082`; в логах proxy запросы `/api/movies` идут в `movies`. Это подтверждает, что ConfigMap действительно применён, а не только лежит в репозитории.

**Что осталось вручную:** запушить исправление в `origin`, дождаться зелёного GitHub Actions run и добавить его URL/скриншот; выпустить PAT с `read:packages` и создать Secret в кластере; затем применить обычные манифесты (без локальной замены `imagePullPolicy`) и выполнить `minikube tunnel`, `/etc/hosts` и `npm run test:kubernetes`. Minikube в этой сессии оставлен запущенным с тестовыми локальными образами; после публикации GHCR-образов обычные манифесты вернут `imagePullPolicy: Always`.


## Задание 4
Для простоты дальнейшего обновления и развертывания вам как архитектуру необходимо так же реализовать helm-чарты для прокси-сервиса и проверить работу 

Для этого:
1. Перейдите в директорию helm и отредактируйте файл values.yaml

```yaml
# Proxy service configuration
proxyService:
  enabled: true
  image:
    repository: ghcr.io/db-exp/cinemaabysstest/proxy-service
    tag: latest
    pullPolicy: Always
  replicas: 1
  resources:
    limits:
      cpu: 300m
      memory: 256Mi
    requests:
      cpu: 100m
      memory: 128Mi
  service:
    port: 80
    targetPort: 8000
    type: ClusterIP
```

- Вместо ghcr.io/db-exp/cinemaabysstest/proxy-service напишите свой путь до образа для всех сервисов
- для imagePullSecret проставьте свое значение (скопируйте из конфигурации kubernetes)
  ```yaml
  imagePullSecrets:
      dockerconfigjson: ewoJImF1dGhzIjogewoJCSJnaGNyLmlvIjogewoJCQkiYXV0aCI6ICJaR0l0Wlhod09tZG9jRjl2UTJocVZIa3dhMWhKVDIxWmFVZHJOV2hRUW10aFVXbFZSbTVaTjJRMFNYUjRZMWM9IgoJCX0KCX0sCgkiY3JlZHNTdG9yZSI6ICJkZXNrdG9wIiwKCSJjdXJyZW50Q29udGV4dCI6ICJkZXNrdG9wLWxpbnV4IiwKCSJwbHVnaW5zIjogewoJCSIteC1jbGktaGludHMiOiB7CgkJCSJlbmFibGVkIjogInRydWUiCgkJfQoJfSwKCSJmZWF0dXJlcyI6IHsKCQkiaG9va3MiOiAidHJ1ZSIKCX0KfQ==
  ```

2. В папке ./templates/services заполните шаблоны для proxy-service.yaml и events-service.yaml (опирайтесь на свою kubernetes конфигурацию - смысл helm'а сделать шаблоны для быстрого обновления и установки)

```yaml
template:
    metadata:
      labels:
        app: proxy-service
    spec:
      containers:
       Тут ваша конфигурация
```

3. Проверьте установку
Сначала удалим установку руками

```bash
kubectl delete all --all -n cinemaabyss
kubectl delete  namespace cinemaabyss
```
Запустите 
```bash
helm install cinemaabyss .\src\kubernetes\helm --namespace cinemaabyss --create-namespace
```
Если в процессе будет ошибка
```code
[2025-04-08 21:43:38,780] ERROR Fatal error during KafkaServer startup. Prepare to shutdown (kafka.server.KafkaServer)
kafka.common.InconsistentClusterIdException: The Cluster ID OkOjGPrdRimp8nkFohYkCw doesn't match stored clusterId Some(sbkcoiSiQV2h_mQpwy05zQ) in meta.properties. The broker is trying to join the wrong cluster. Configured zookeeper.connect may be wrong.
```

Проверьте развертывание:
```bash
kubectl get pods -n cinemaabyss
minikube tunnel
```

Потом вызовите 
https://cinemaabyss.example.com/api/movies
и приложите скриншот развертывания helm и вывода https://cinemaabyss.example.com/api/movies


# Задание 5
Компания планирует активно развиваться и для повышения надежности, безопасности, реализации сетевых паттернов типа Circuit Breaker и канареечного деплоя вам как архитектору необходимо развернуть istio и настроить circuit breaker для monolith и movies сервисов.

```bash

helm repo add istio https://istio-release.storage.googleapis.com/charts
helm repo update

helm install istio-base istio/base -n istio-system --set defaultRevision=default --create-namespace
helm install istio-ingressgateway istio/gateway -n istio-system
helm install istiod istio/istiod -n istio-system --wait

helm install cinemaabyss .\src\kubernetes\helm --namespace cinemaabyss --create-namespace

kubectl label namespace cinemaabyss istio-injection=enabled --overwrite

kubectl get namespace -L istio-injection

kubectl apply -f .\src\kubernetes\circuit-breaker-config.yaml -n cinemaabyss

```

Тестирование

# fortio
```bash
kubectl apply -f https://raw.githubusercontent.com/istio/istio/release-1.25/samples/httpbin/sample-client/fortio-deploy.yaml -n cinemaabyss
```

# Get the fortio pod name
```bash
FORTIO_POD=$(kubectl get pod -n cinemaabyss | grep fortio | awk '{print $1}')

kubectl exec -n cinemaabyss $FORTIO_POD -c fortio -- fortio load -c 50 -qps 0 -n 500 -loglevel Warning http://movies-service:8081/api/movies
```
Например,

```bash
kubectl exec -n cinemaabyss fortio-deploy-b6757cbbb-7c9qg  -c fortio -- fortio load -c 50 -qps 0 -n 500 -loglevel Warning http://movies-service:8081/api/movies
```

Вывод будет типа такого

```bash
IP addresses distribution:
10.106.113.46:8081: 421
Code 200 : 79 (15.8 %)
Code 500 : 22 (4.4 %)
Code 503 : 399 (79.8 %)
```
Можно еще проверить статистику

```bash
kubectl exec -n cinemaabyss fortio-deploy-b6757cbbb-7c9qg -c istio-proxy -- pilot-agent request GET stats | grep movies-service | grep pending
```

И там смотрим 

```bash
cluster.outbound|8081||movies-service.cinemaabyss.svc.cluster.local;.upstream_rq_pending_total: 311 - столько раз срабатывал circuit breaker
You can see 21 for the upstream_rq_pending_overflow value which means 21 calls so far have been flagged for circuit breaking.
```

Приложите скриншот работы circuit breaker'а

Удаляем все
```bash
istioctl uninstall --purge
kubectl delete namespace istio-system
kubectl delete all --all -n cinemaabyss
kubectl delete namespace cinemaabyss
```
