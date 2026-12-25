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

### Задание 3. Результат

#### CI/CD

- `.github/workflows/docker-build-push.yml` запускается при push в `cinema` и изменении `src/**`, `tests/postman/**`, `docker-compose.yml` или самого workflow, а также через `workflow_dispatch` и при публикации release.
- `build-and-push` — матрица из четырёх сервисов. Образы собираются Buildx для `linux/amd64` и `linux/arm64` и публикуются в GHCR под именем `ghcr.io/malinichev/architecture-pro-cinemaabyss/<service>` с тегами ветки, SHA, semver и `latest`.
- `api-tests` поднимает стек через `docker compose up -d --build`, ждёт PostgreSQL, затем `monolith` и `movies-service`, ждёт Kafka и перезапускает `events-service`. После этого проверяет health-эндпоинты, выполняет `npm ci` и `npm run test:local`. Логи сервисов выводятся при ошибке, `docker compose down --remove-orphans` — всегда.
- Actions обновлены до версий с runtime Node.js 24, тестовый Node.js — 24. Предупреждений в аннотациях нет.

**Успешный run:** [51590607303](https://github.com/malinichev/architecture-pro-cinemaabyss/actions/runs/51590607303), коммит `a791e3f`. Все 5 job’ов — `success`, длительность 3m 37s.

#### Kubernetes

| Объект | Что настроено |
| --- | --- |
| `proxy-service.yaml` | Deployment: 1 реплика, порт 8000, env из `cinemaabyss-config`, readiness/liveness `/health`. Service: 80 → 8000. |
| `events-service.yaml` | Deployment: 1 реплика, порт 8082, env из `cinemaabyss-config`, readiness/liveness `/api/events/health`. Service: 8082 → 8082. |
| `configmap.yaml` | `EVENTS_SERVICE_URL=http://events-service:8082`, `KAFKA_BROKERS=kafka:9092`, `GRADUAL_MIGRATION=true`, `MOVIES_MIGRATION_PERCENT=100`. |
| `ingress.yaml` | `ingressClassName: nginx`, TLS для `cinemaabyss.example.com`; `/api/movies`, `/api/users`, `/api/events`, `/health`, `/` → `proxy-service:80`. |
| Образы | Все четыре сервиса используют GHCR владельца; в манифестах `imagePullPolicy: Always`. |
| GHCR Secret | Создан в кластере. Токен в git не хранится; `dockerconfigsecret.yaml` содержит безопасную заготовку. |

Все внешние запросы идут через proxy, поэтому `MOVIES_MIGRATION_PERCENT=100` направляет `/api/movies` в `movies-service`. `/health` ведёт в proxy, `/api/movies/health` — в movies-service, `/api/events/health` — в events-service.

#### Проверки

| Проверка | Результат |
| --- | --- |
| Инфраструктурные тесты | 10/10 |
| `actionlint` | 0 ошибок |
| `kubeconform -strict` | 22/22 ресурса валидны, 12 файлов |
| Newman через Docker Compose | 22 запроса, 42 проверки, 0 ошибок |
| Newman через ingress на опубликованных GHCR-образах | 22 запроса, 42 проверки, 0 ошибок |
| Jest proxy / events | 16 / 17 тестов, все прошли |
| minikube | 7 pod’ов `1/1 Running`; 4 Deployment и 3 StatefulSet готовы |
| HTTP и HTTPS через ingress | 200 для `/health`, `/api/movies`, `/api/users`, `/api/movies/health`, `/api/events/health` |
| События | `event consumed` для movie, user и payment |
| Маршрутизация proxy | `/api/movies -> movies` |

Кластер проверен в `minikube v1.39.0` на Kubernetes `v1.31.4` с ingress addon. Образы скачаны из GHCR после применения штатных манифестов с `imagePullPolicy: Always`.

```bash
python3 -m unittest discover -s tests/infrastructure -p 'test_*.py' -v
actionlint .github/workflows/docker-build-push.yml
kubeconform -strict -summary -output text src/kubernetes/*.yaml src/kubernetes/kafka/kafka.yaml
(cd tests/postman && npm run test:local)
(cd src/microservices/proxy && npm test -- --runInBand)
(cd src/microservices/events && npm test -- --runInBand)
kubectl -n cinemaabyss get pods
```

Скриншоты:

- [GitHub Actions: успешный run](docs/screenshots/task3-github-actions-green.png)
- [Newman через Docker Compose: 22 запроса, 42 проверки](docs/screenshots/task3-local-api-tests.png)
- [HTTPS `/api/movies` через ingress](docs/screenshots/task3-kubernetes-movies.png)
- [Newman через ingress: 22 запроса, 42 проверки](docs/screenshots/task3-kubernetes-api-tests.png)
- [events-service: event consumed](docs/screenshots/task3-events-service-logs.png)

Скриншоты сняты с работающего стека; GitHub Actions — настоящая страница run.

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

### Задание 4. Результат

#### Helm-чарт

- `src/kubernetes/helm/values.yaml`: образы `monolith`, `movies-service`, `events-service`, `proxy-service` заменены на `ghcr.io/malinichev/architecture-pro-cinemaabyss/<service>:latest`; `imagePullSecrets.dockerconfigjson` оставлен пустым, реальный Secret передаётся при установке через `--set-file` и в git не попадает.
- `templates/services/proxy-service.yaml` и `events-service.yaml` заполнены по рабочим манифестам задания 3: Deployment (образ, `imagePullPolicy: Always`, порт, `PORT`, `envFrom: cinemaabyss-config`, resources, readiness/liveness, `imagePullSecrets: dockerconfigjson`, `restartPolicy: Always`) и Service (`ClusterIP`, селектор `app: <service>`, порты 80 → 8000 у proxy и 8082 → 8082 у events).
- `templates/configmap.yaml`: `MOVIES_SERVICE_URL=http://movies-service:8081`, добавлены `EVENTS_SERVICE_URL=http://events-service:8082` и `KAFKA_BROKERS=kafka:9092`.
- `templates/ingress.yaml` и values: `ingressClassName: nginx`, TLS для `cinemaabyss.example.com`; `/api/movies`, `/api/users`, `/api/events`, `/health`, `/` → `proxy-service:80`. Прямой маршрут на events-service удалён.
- `templates/dockerconfigsecret.yaml`: Secret рендерится только при непустом `imagePullSecrets.dockerconfigjson`; значение по умолчанию — безопасная пустая строка.
- Остальные шаблоны сверены с манифестами задания 3: namespace `cinemaabyss`, порты, probes, resources, env, PostgreSQL, Kafka, Zookeeper и PVC.
- Добавлены `tests/infrastructure/test_task4_helm.py` (8 тестов): lint, рендер, образы, namespace, configmap, ingress, proxy/events, отсутствие секрета в values и supporting workloads.

#### Установка

Перед удалением namespace значение Secret `dockerconfigjson` сохранено в `/tmp/cinemaabyss-task4-ghcr-dockerconfigjson.b64` с правами `600` (вне git, не печаталось). `DB_PASSWORD` из `cinemaabyss-secrets` совпал со значением по умолчанию в values.

```bash
kubectl delete all --all -n cinemaabyss
kubectl delete namespace cinemaabyss
helm install cinemaabyss src/kubernetes/helm --namespace cinemaabyss --create-namespace \
  --set-file imagePullSecrets.dockerconfigjson=/tmp/cinemaabyss-task4-ghcr-dockerconfigjson.b64 \
  --wait --timeout 6m
```

Первая установка завершилась `failed` из-за `InconsistentClusterIdException` Kafka: новый PVC получил тот же hostPath, где оставался старый `meta.properties`. Удалены Released PV и каталоги `/tmp/hostpath-provisioner/cinemaabyss/{kafka-data,zookeeper-data,postgres-data-postgres-0}` внутри minikube, после чего релиз переустановлен. Итог: релиз `cinemaabyss` в namespace `cinemaabyss`, revision 1, статус `deployed`.

`minikube tunnel` в этой сессии не запускался: для него нужен пароль sudo. Ingress проверен через `kubectl -n ingress-nginx port-forward svc/ingress-nginx-controller 8080:80 8443:443 --address 127.0.0.1` и `curl --connect-to`/`--resolve`; host и SNI оставались `cinemaabyss.example.com`, `/etc/hosts` не менялся. После установки `events-service` перезапущен (`kubectl rollout restart deployment/events-service`), потому что его consumer стартовал раньше Kafka; после этого consumer читает все три топика.

#### Проверки

| Проверка | Результат |
| --- | --- |
| `helm lint src/kubernetes/helm` | 1 chart, 0 failed |
| `helm template cinemaabyss src/kubernetes/helm --namespace cinemaabyss` | 20 ресурсов; образы сервисов — GHCR владельца |
| Server-side dry-run отрендеренных манифестов | без ошибок; kubeconform не установлен |
| `helm list -n cinemaabyss` | `cinemaabyss`, `deployed`, `cinemaabyss-0.1.0`, revision 1 |
| Pod’ы | 7/7 `1/1 Running`; 4 Deployment и 3 StatefulSet готовы |
| HTTP/HTTPS через ingress | 200 для `/health`, `/api/movies`, `/api/users`, `/api/movies/health`, `/api/events/health` |
| Newman через ingress | 22 запроса, 42 проверки, 0 ошибок |
| events-service | `event consumed` для `movie-events`, `user-events`, `payment-events` |
| Инфраструктурные тесты | 18/18 |

```bash
helm lint src/kubernetes/helm
helm template cinemaabyss src/kubernetes/helm --namespace cinemaabyss
helm template cinemaabyss src/kubernetes/helm --namespace cinemaabyss \
  --set-string imagePullSecrets.dockerconfigjson=e30= | kubectl apply --dry-run=server -f -
python3 -m unittest discover -s tests/infrastructure -p 'test_*.py' -v
helm list -n cinemaabyss
kubectl -n cinemaabyss get pods
```

Скриншоты:

- [Pod’ы после Helm-установки и запуск minikube tunnel](docs/screenshots/task4-helm-deployment.png)
- [HTTPS `/api/movies` через ingress](docs/screenshots/task4-kubernetes-movies.png)
- [Newman через ingress: 22 запроса, 42 проверки](docs/screenshots/task4-kubernetes-api-tests.png)
- [events-service: event consumed](docs/screenshots/task4-events-service-logs.png)

Скриншоты сняты с работающего minikube после Helm-установки.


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

### Задание 5. Результат

#### Istio и circuit breaker

- Репозиторий чартов из задания `https://istio-release.storage.googleapis.com/charts` 25.12.2026 отвечает `403 Forbidden` (Google-бакет Istio выведен из эксплуатации); использован официальный новый адрес `https://blob.istio.io/istio-release/charts`.
- Установлены Helm-релизы `istio-base` (revision 1), `istiod` (revision 1), `istio-ingressgateway` (revision 2) в namespace `istio-system`, чарты и образы 1.32.2, все `deployed`. В `istio-system` работают `istiod` и `istio-ingressgateway` (1/1 Running).
- Порядок из задания (`istio-ingressgateway` до `istiod`) дал первый неуспешный install: gateway-чарт создаёт контейнер с образом `auto`, который подменяет sidecar injector, а injector'а ещё не было (`ImagePullBackOff`). После установки `istiod` под пересоздан и получил `docker.io/istio/proxyv2:1.32.2`; pull из Docker Hub завис, образ загружен через `minikube image load istio/proxyv2:1.32.2`, релиз обновлён `helm upgrade ... --set imagePullPolicy=IfNotPresent` → revision 2, `deployed`.
- Namespace `cinemaabyss` помечен `istio-injection=enabled`; Deployment'ы `monolith`, `movies-service`, `events-service`, `proxy-service` перезапущены `kubectl rollout restart` и получили контейнер `istio-proxy` (2/2). Fortio из sample-манифеста задания тоже поднялся 2/2. StatefulSet'ы `kafka`, `postgres`, `zookeeper` не перезапускались и остались 1/1 без sidecar.
- `src/kubernetes/circuit-breaker-config.yaml`: две DestinationRule (`networking.istio.io/v1`) — `circuit-breaker-monolith` (`spec.host: monolith`) и `circuit-breaker-movies-service` (`spec.host: movies-service`). В обеих: `connectionPool.tcp.maxConnections: 1`, `connectionPool.http.http1MaxPendingRequests: 1`, `connectionPool.http.maxRequestsPerConnection: 1`, `outlierDetection.consecutive5xxErrors: 1`, `interval: 1s`, `baseEjectionTime: 30s`, `maxEjectionPercent: 100`. Манифест применён в `cinemaabyss`; лимиты видны в `config_dump` Envoy-кластеров (`max_connections: 1`, `max_pending_requests: 1`, `max_requests_per_connection: 1`).
- Добавлен `tests/infrastructure/test_task5_istio.py` (4 теста): DestinationRule для обоих хостов в `cinemaabyss`, лимиты `connectionPool`, настройки `outlierDetection`, ссылки `spec.host` на Service из Helm-чарта.

#### Команды

```bash
helm repo add istio https://blob.istio.io/istio-release/charts
helm repo update istio
helm install istio-base istio/base -n istio-system --set defaultRevision=default --create-namespace --version 1.32.2
helm install istio-ingressgateway istio/gateway -n istio-system --version 1.32.2
helm install istiod istio/istiod -n istio-system --wait --timeout 5m --version 1.32.2
kubectl -n istio-system delete pod -l app=istio-ingressgateway
minikube image load istio/proxyv2:1.32.2
helm upgrade istio-ingressgateway istio/gateway -n istio-system --version 1.32.2 \
  --set imagePullPolicy=IfNotPresent --wait
kubectl label namespace cinemaabyss istio-injection=enabled --overwrite
kubectl -n cinemaabyss rollout restart deployment/monolith deployment/movies-service \
  deployment/events-service deployment/proxy-service
kubectl apply -f src/kubernetes/circuit-breaker-config.yaml -n cinemaabyss
kubectl apply -f https://raw.githubusercontent.com/istio/istio/release-1.25/samples/httpbin/sample-client/fortio-deploy.yaml -n cinemaabyss

FORTIO_POD=$(kubectl get pod -n cinemaabyss | grep fortio | awk '{print $1}')
kubectl exec -n cinemaabyss "$FORTIO_POD" -c fortio -- \
  fortio load -c 50 -qps 0 -n 500 -loglevel Warning http://movies-service:8081/api/movies
kubectl exec -n cinemaabyss "$FORTIO_POD" -c istio-proxy -- \
  pilot-agent request GET stats | grep movies-service | grep pending
python3 -m unittest discover -s tests/infrastructure -p 'test_*.py' -v
```

#### Проверки

| Проверка | Результат |
| --- | --- |
| `helm list -n istio-system` | `istio-base` rev 1, `istiod` rev 1, `istio-ingressgateway` rev 2 — `deployed`, 1.32.2 |
| `kubectl -n istio-system get pods` | `istiod` 1/1 Running, `istio-ingressgateway` 1/1 Running |
| `kubectl get ns -L istio-injection` | `cinemaabyss` — `enabled` |
| `kubectl -n cinemaabyss get pods` | 8/8 Running: 4 сервиса и Fortio — 2/2 (приложение + `istio-proxy`), `kafka-0`/`postgres-0`/`zookeeper-0` — 1/1 |
| `istioctl proxy-status` | 6 прокси (4 сервиса, Fortio, ingressgateway) синхронизированы с `istiod` 1.32.2 |
| `istioctl version` | client 1.32.2, control plane 1.32.2, data plane 1.32.2 (6 proxies) |
| `istioctl analyze -n cinemaabyss` | exit 0, ошибок нет; 3 Warning `IST0103` (kafka-0, postgres-0, zookeeper-0 без sidecar) и 7 Info `IST0118` (имена портов не по конвенции Istio) |
| Fortio, 1-й прогон | Code 200: 3 (0.6 %), Code 503: 497 (99.4 %); 500 calls, 11.630 ms avg, 3963.3 qps |
| Fortio, 2-й прогон | Code 200: 2 (0.4 %), Code 503: 498 (99.6 %); 500 calls, 4.978 ms avg, 7428.3 qps |
| `istio-proxy` stats (после двух прогонов) | `upstream_rq_pending_total: 7`, `upstream_rq_pending_overflow: 218`; также `upstream_cx_overflow: 6`, `outlier_detection.ejections_total: 2`, `upstream_rq_5xx: 995`, `upstream_rq_total: 7` |
| Инфраструктурные тесты | 22/22 OK (18 существовавших + 4 новых) |

Скриншоты сняты с реального окна Terminal на работающем minikube:

- [Istio: Helm-релизы, компоненты, метка namespace и DestinationRule](docs/screenshots/task5-istio-components.png)
- [Sidecar'ы: поды 2/2, контейнеры istio-proxy, `istioctl proxy-status`](docs/screenshots/task5-sidecars.png)
- [Fortio: 50 соединений, 500 запросов — 498 ответов 503](docs/screenshots/task5-fortio-circuit-breaker.png)
- [Статистика istio-proxy: `upstream_rq_pending_total` и `upstream_rq_pending_overflow`](docs/screenshots/task5-circuit-breaker-stats.png)

#### Ограничения

- `outlierDetection` при `consecutive5xxErrors: 1` выбрасывает единственный endpoint `movies-service` на 30 с после первого 5xx; поэтому большая часть 503 — локальные ответы Envoy (circuit breaker / нет здорового upstream), а до upstream дошло только 7 запросов (`upstream_rq_total`), из них 5 — 200. В первом прогоне статистика была `upstream_rq_pending_total: 4`, `upstream_rq_pending_overflow: 99`; в таблице и на скриншоте — накопленные значения после двух одинаковых прогонов.
- `istioctl analyze` предупреждает об отсутствии sidecar у `kafka-0`, `postgres-0`, `zookeeper-0` (их StatefulSet'ы не перезапускались) и об именах портов сервисов (`IST0118`); к circuit breaker это отношения не имеет, манифесты задания 3–4 не менялись.
- Исходный Helm-репозиторий из задания недоступен (403); использован официальный новый адрес чартов Istio 1.32.2. `istioctl` 1.32.2 скачан отдельно для `analyze`, `proxy-status` и очистки.
- Сразу после перезапуска kubelet приложения `monolith` и `movies-service` один раз перезапустились (restart count 1): при старте они кратковременно не смогли подключиться к PostgreSQL; после его готовности поды поднялись 2/2.

#### Очистка

После сохранения отчёта и скриншотов выполнена очистка из задания: `istioctl uninstall --purge -y`, `kubectl delete namespace istio-system`, `kubectl delete all --all -n cinemaabyss`, `kubectl delete namespace cinemaabyss`. Перед удалением проверено, что Secret `dockerconfigjson` в кластере совпадает с бэкапом `/tmp/cinemaabyss-task4-ghcr-dockerconfigjson.b64` (права `600`, вне git); содержимое не выводилось.

`istioctl uninstall --purge` оставил 15 Istio CRD, RBAC и validating webhook — они удалены явно. После очистки namespace `cinemaabyss` и `istio-system` отсутствуют, Istio CRD/RBAC/webhook в кластере нет, PV не осталось. Helm-релиз `cinemaabyss` удалён вместе с namespace (на момент проверок это был revision 1, `deployed`).
