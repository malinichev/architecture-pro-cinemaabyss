import shutil
import subprocess
import unittest
from pathlib import Path

import yaml


ROOT = Path(__file__).resolve().parents[2]
HELM_CHART = ROOT / "src" / "kubernetes" / "helm"
IMAGE_PREFIX = "ghcr.io/malinichev/architecture-pro-cinemaabyss/"
NAMESPACE = "cinemaabyss"
HOST = "cinemaabyss.example.com"
HELM = shutil.which("helm")


def run_helm(*arguments):
    return subprocess.run(
        ["helm", *arguments],
        capture_output=True,
        text=True,
        check=False,
    )


def render_chart(*extra_arguments):
    result = run_helm(
        "template",
        "cinemaabyss",
        str(HELM_CHART),
        "--namespace",
        NAMESPACE,
        *extra_arguments,
    )
    if result.returncode != 0:
        raise AssertionError(f"helm template failed:\n{result.stdout}\n{result.stderr}")
    return [document for document in yaml.safe_load_all(result.stdout) if document]


def find_resource(documents, kind, name):
    matches = [
        document
        for document in documents
        if document.get("kind") == kind and document.get("metadata", {}).get("name") == name
    ]
    if len(matches) != 1:
        raise AssertionError(f"expected one {kind}/{name}, got {len(matches)}")
    return matches[0]


@unittest.skipIf(HELM is None, "helm CLI is not installed")
class HelmChartTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.documents = render_chart()

    def test_chart_lints_without_errors(self):
        result = run_helm("lint", str(HELM_CHART))
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertNotIn("[ERROR]", result.stdout + result.stderr)

    def test_rendered_workloads_use_owner_images_and_pull_secret(self):
        deployments = {
            document["metadata"]["name"]
            for document in self.documents
            if document.get("kind") == "Deployment"
        }
        statefulsets = {
            document["metadata"]["name"]
            for document in self.documents
            if document.get("kind") == "StatefulSet"
        }
        self.assertEqual(
            deployments, {"monolith", "movies-service", "events-service", "proxy-service"}
        )
        self.assertEqual(statefulsets, {"postgres", "kafka", "zookeeper"})

        for service in ("monolith", "movies-service", "events-service", "proxy-service"):
            with self.subTest(service=service):
                deployment = find_resource(self.documents, "Deployment", service)
                container = deployment["spec"]["template"]["spec"]["containers"][0]
                self.assertEqual(container["image"], f"{IMAGE_PREFIX}{service}:latest")
                self.assertEqual(container["imagePullPolicy"], "Always")
                self.assertIn(
                    {"name": "dockerconfigjson"},
                    deployment["spec"]["template"]["spec"]["imagePullSecrets"],
                )

        for kind, name, image in (
            ("StatefulSet", "postgres", "postgres:14"),
            ("StatefulSet", "kafka", "wurstmeister/kafka:2.13-2.7.0"),
            ("StatefulSet", "zookeeper", "wurstmeister/zookeeper:latest"),
        ):
            with self.subTest(workload=name):
                workload = find_resource(self.documents, kind, name)
                container = workload["spec"]["template"]["spec"]["containers"][0]
                self.assertEqual(container["image"], image)

    def test_namespaced_resources_are_rendered_in_cinemaabyss(self):
        for document in self.documents:
            if document.get("kind") in ("Namespace", "ClusterRole", "ClusterRoleBinding"):
                continue
            with self.subTest(kind=document["kind"], name=document["metadata"]["name"]):
                self.assertEqual(document["metadata"].get("namespace"), NAMESPACE)

    def test_configmap_matches_task3_environment(self):
        configmap = find_resource(self.documents, "ConfigMap", "cinemaabyss-config")
        data = configmap["data"]
        self.assertEqual(data["MONOLITH_URL"], "http://monolith:8080")
        self.assertEqual(data["MOVIES_SERVICE_URL"], "http://movies-service:8081")
        self.assertEqual(data["EVENTS_SERVICE_URL"], "http://events-service:8082")
        self.assertEqual(data["KAFKA_BROKERS"], "kafka:9092")
        self.assertEqual(data["GRADUAL_MIGRATION"], "true")
        self.assertEqual(data["MOVIES_MIGRATION_PERCENT"], "100")

    def test_ingress_routes_public_api_and_health_through_proxy(self):
        ingress = find_resource(self.documents, "Ingress", "cinemaabyss-ingress")
        self.assertEqual(ingress["spec"]["ingressClassName"], "nginx")
        rule = next(
            rule for rule in ingress["spec"]["rules"] if rule["host"] == HOST
        )
        routes = {}
        for item in rule["http"]["paths"]:
            backend = item["backend"]["service"]
            routes[item["path"]] = (
                item["pathType"],
                backend["name"],
                backend["port"]["number"],
            )
        for path in ("/", "/api/movies", "/api/users", "/api/events", "/health"):
            with self.subTest(path=path):
                self.assertEqual(routes.get(path), ("Prefix", "proxy-service", 80))
        tls_hosts = [
            host
            for tls in ingress["spec"].get("tls", [])
            for host in tls.get("hosts", [])
        ]
        self.assertIn(HOST, tls_hosts)

    def test_proxy_and_events_match_task3_manifests(self):
        expected = {
            "proxy-service": {
                "port": 8000,
                "probe": "/health",
                "limits": {"cpu": "300m", "memory": "256Mi"},
                "requests": {"cpu": "100m", "memory": "128Mi"},
            },
            "events-service": {
                "port": 8082,
                "probe": "/api/events/health",
                "limits": {"cpu": "300m", "memory": "256Mi"},
                "requests": {"cpu": "100m", "memory": "128Mi"},
            },
        }
        for name, values in expected.items():
            with self.subTest(service=name):
                deployment = find_resource(self.documents, "Deployment", name)
                service = find_resource(self.documents, "Service", name)
                pod_spec = deployment["spec"]["template"]["spec"]
                container = pod_spec["containers"][0]
                self.assertEqual(container["name"], name)
                self.assertIn({"containerPort": values["port"]}, container["ports"])
                self.assertIn({"name": "PORT", "value": str(values["port"])}, container["env"])
                self.assertIn(
                    {"configMapRef": {"name": "cinemaabyss-config"}},
                    container["envFrom"],
                )
                self.assertEqual(container["resources"]["limits"], values["limits"])
                self.assertEqual(container["resources"]["requests"], values["requests"])
                for probe in ("readinessProbe", "livenessProbe"):
                    http_get = container[probe]["httpGet"]
                    self.assertEqual(http_get["path"], values["probe"])
                    self.assertEqual(http_get["port"], values["port"])
                self.assertIn(
                    {"name": "dockerconfigjson"}, pod_spec["imagePullSecrets"]
                )
                self.assertEqual(pod_spec["restartPolicy"], "Always")
                self.assertEqual(service["spec"]["type"], "ClusterIP")
                self.assertEqual(service["spec"]["selector"], {"app": name})
                self.assertEqual(
                    service["spec"]["ports"],
                    [
                        {
                            "name": "http",
                            "port": 80 if name == "proxy-service" else values["port"],
                            "targetPort": values["port"],
                        }
                    ],
                )

    def test_image_pull_secret_value_is_not_committed(self):
        with (HELM_CHART / "values.yaml").open(encoding="utf-8") as stream:
            values = yaml.safe_load(stream)
        self.assertEqual(values["imagePullSecrets"]["dockerconfigjson"], "")
        self.assertNotIn("db-exp", (HELM_CHART / "values.yaml").read_text(encoding="utf-8"))
        self.assertFalse(
            any(
                document.get("kind") == "Secret"
                and document["metadata"]["name"] == "dockerconfigjson"
                for document in self.documents
            ),
            "the default render must not create a dockerconfigjson Secret",
        )

        # With an explicit value the chart renders the dockerconfigjson Secret.
        secret_documents = render_chart(
            "--set-string", "imagePullSecrets.dockerconfigjson=e30="
        )
        secret = find_resource(secret_documents, "Secret", "dockerconfigjson")
        self.assertEqual(secret["type"], "kubernetes.io/dockerconfigjson")
        self.assertEqual(secret["data"][".dockerconfigjson"], "e30=")

    def test_supporting_workloads_match_task3_ports_and_storage(self):
        postgres = find_resource(self.documents, "StatefulSet", "postgres")
        postgres_container = postgres["spec"]["template"]["spec"]["containers"][0]
        self.assertIn({"containerPort": 5432}, postgres_container["ports"])
        self.assertEqual(postgres_container["readinessProbe"]["exec"]["command"][0], "pg_isready")
        claim = postgres["spec"]["volumeClaimTemplates"][0]
        self.assertEqual(claim["metadata"]["name"], "postgres-data")
        self.assertEqual(claim["spec"]["resources"]["requests"]["storage"], "10Gi")

        postgres_env = {
            item["name"]: item for item in postgres_container["env"]
        }
        self.assertEqual(
            postgres_env["POSTGRES_DB"]["valueFrom"]["configMapKeyRef"]["key"], "DB_NAME"
        )
        self.assertEqual(
            postgres_env["POSTGRES_PASSWORD"]["valueFrom"]["secretKeyRef"]["key"],
            "DB_PASSWORD",
        )

        kafka = find_resource(self.documents, "StatefulSet", "kafka")
        kafka_container = kafka["spec"]["template"]["spec"]["containers"][0]
        env = {item["name"]: item["value"] for item in kafka_container["env"]}
        self.assertEqual(env["KAFKA_ZOOKEEPER_CONNECT"], "zookeeper:2181")
        self.assertEqual(
            env["KAFKA_CREATE_TOPICS"],
            "movie-events:1:1,user-events:1:1,payment-events:1:1",
        )
        for name, port in (("postgres", 5432), ("kafka", 9092), ("zookeeper", 2181)):
            with self.subTest(service=name):
                service = find_resource(self.documents, "Service", name)
                self.assertIn(port, [item["port"] for item in service["spec"]["ports"]])


if __name__ == "__main__":
    unittest.main()
