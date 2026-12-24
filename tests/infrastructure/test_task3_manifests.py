import base64
import json
import re
import unittest
from pathlib import Path

import yaml


ROOT = Path(__file__).resolve().parents[2]
KUBERNETES = ROOT / "src" / "kubernetes"
WORKFLOW = ROOT / ".github" / "workflows" / "docker-build-push.yml"
IMAGE_PREFIX = "ghcr.io/malinichev/architecture-pro-cinemaabyss/"


def load_yaml(path):
    with path.open(encoding="utf-8") as stream:
        return yaml.safe_load(stream)


def load_documents(path):
    with path.open(encoding="utf-8") as stream:
        return [document for document in yaml.safe_load_all(stream) if document]


def load_workflow():
    # BaseLoader keeps the YAML 1.1 key "on" as a string instead of a boolean.
    with WORKFLOW.open(encoding="utf-8") as stream:
        return yaml.load(stream, Loader=yaml.BaseLoader)


def find_resource(path, kind, name):
    matches = [
        document
        for document in load_documents(path)
        if document.get("kind") == kind and document.get("metadata", {}).get("name") == name
    ]
    if len(matches) != 1:
        raise AssertionError(f"{path}: expected one {kind}/{name}, got {len(matches)}")
    return matches[0]


class WorkflowTests(unittest.TestCase):
    def test_workflow_is_triggered_for_cinema_and_changed_source(self):
        self.assertTrue(WORKFLOW.is_file(), f"missing workflow: {WORKFLOW}")
        workflow = load_workflow()
        push = workflow["on"]["push"]
        self.assertIn("cinema", push["branches"])
        self.assertIn("src/**", push["paths"])
        self.assertIn(".github/workflows/docker-build-push.yml", push["paths"])
        self.assertIn("published", workflow["on"]["release"]["types"])

    def test_build_job_publishes_all_services_to_ghcr(self):
        workflow = load_workflow()
        job = workflow["jobs"]["build-and-push"]
        self.assertEqual(job["permissions"]["packages"], "write")
        self.assertEqual(workflow["env"]["REGISTRY"], "ghcr.io")

        images = {
            item["service"]: item["context"]
            for item in job["strategy"]["matrix"]["include"]
        }
        self.assertEqual(
            images,
            {
                "monolith": "./src/monolith",
                "movies-service": "./src/microservices/movies",
                "events-service": "./src/microservices/events",
                "proxy-service": "./src/microservices/proxy",
            },
        )

        steps = job["steps"]
        login = next(step for step in steps if str(step.get("uses", "")).startswith("docker/login-action@"))
        self.assertEqual(login["with"]["registry"], "${{ env.REGISTRY }}")
        self.assertEqual(login["with"]["username"], "${{ github.actor }}")
        self.assertEqual(login["with"]["password"], "${{ secrets.GITHUB_TOKEN }}")

        build = next(step for step in steps if str(step.get("uses", "")).startswith("docker/build-push-action@"))
        self.assertEqual(build["with"]["context"], "${{ matrix.context }}")
        self.assertEqual(build["with"]["push"], "true")

    def test_actions_use_node24_compatible_major_versions(self):
        workflow = load_workflow()
        uses = [
            step["uses"]
            for job in workflow["jobs"].values()
            for step in job["steps"]
            if "uses" in step
        ]
        expected_majors = {
            "actions/checkout": "v7",
            "actions/setup-node": "v7",
            "docker/setup-qemu-action": "v4",
            "docker/setup-buildx-action": "v4",
            "docker/login-action": "v4",
            "docker/metadata-action": "v6",
            "docker/build-push-action": "v7",
        }
        for action, major in expected_majors.items():
            with self.subTest(action=action):
                matching = [use for use in uses if use.startswith(action + "@")]
                self.assertTrue(matching)
                self.assertTrue(all(use.endswith("@" + major) for use in matching), matching)

    def test_api_tests_job_starts_stack_waits_and_runs_newman(self):
        job = load_workflow()["jobs"]["api-tests"]
        steps = job["steps"]
        commands = "\n".join(step.get("run", "") for step in steps)
        self.assertIn("docker compose up -d --build", commands)
        self.assertIn("http://127.0.0.1:8080/health", commands)
        self.assertIn("http://127.0.0.1:8081/api/movies/health", commands)
        self.assertIn("http://127.0.0.1:8082/api/events/health", commands)
        self.assertIn("http://127.0.0.1:8000/health", commands)
        self.assertIn("kafka-topics.sh", commands)
        self.assertIn("npm ci", commands)
        self.assertIn("npm run test:local", commands)
        self.assertIn("docker compose down", commands)
        cleanup = next(step for step in steps if "docker compose down" in step.get("run", ""))
        self.assertEqual(cleanup.get("if"), "always()")

    def test_api_tests_starts_dependent_services_after_their_dependencies(self):
        job = load_workflow()["jobs"]["api-tests"]
        commands = "\n".join(step.get("run", "") for step in job["steps"])
        self.assertIn("pg_isready", commands)
        self.assertIn("docker compose up -d --no-deps monolith movies-service", commands)
        self.assertIn("docker compose restart events-service", commands)
        self.assertLess(commands.index("pg_isready"), commands.index("--no-deps monolith movies-service"))
        self.assertLess(commands.index("kafka-topics.sh"), commands.index("docker compose restart events-service"))


class KubernetesManifestTests(unittest.TestCase):
    def test_events_and_proxy_have_deployments_and_services(self):
        for name, port in (("proxy-service", 8000), ("events-service", 8082)):
            with self.subTest(service=name):
                path = KUBERNETES / f"{name}.yaml"
                deployment = find_resource(path, "Deployment", name)
                service = find_resource(path, "Service", name)
                self.assertEqual(deployment["spec"]["selector"]["matchLabels"], {"app": name})
                self.assertEqual(
                    deployment["spec"]["template"]["metadata"]["labels"], {"app": name}
                )
                self.assertEqual(service["spec"]["selector"], {"app": name})
                container = deployment["spec"]["template"]["spec"]["containers"][0]
                self.assertEqual(container["name"], name)
                self.assertEqual(container["image"], f"{IMAGE_PREFIX}{name}:latest")
                self.assertIn({"containerPort": port}, container["ports"])
                self.assertEqual(service["spec"]["ports"][0]["targetPort"], port)
                self.assertTrue(container.get("readinessProbe"))
                self.assertTrue(container.get("livenessProbe"))

    def test_configmap_contains_all_proxy_and_events_variables(self):
        configmap = find_resource(
            KUBERNETES / "configmap.yaml", "ConfigMap", "cinemaabyss-config"
        )
        data = configmap["data"]
        self.assertEqual(data["MONOLITH_URL"], "http://monolith:8080")
        self.assertEqual(data["MOVIES_SERVICE_URL"], "http://movies-service:8081")
        self.assertEqual(data["EVENTS_SERVICE_URL"], "http://events-service:8082")
        self.assertEqual(data["KAFKA_BROKERS"], "kafka:9092")
        self.assertIn(data["GRADUAL_MIGRATION"], ("true", "false"))
        self.assertRegex(data["MOVIES_MIGRATION_PERCENT"], r"^(?:100|[1-9]?\d)$")

    def test_ingress_routes_public_api_and_health_through_proxy(self):
        ingress = find_resource(KUBERNETES / "ingress.yaml", "Ingress", "cinemaabyss-ingress")
        self.assertEqual(ingress["spec"]["ingressClassName"], "nginx")
        rules = ingress["spec"]["rules"]
        rule = next(rule for rule in rules if rule["host"] == "cinemaabyss.example.com")
        routes = {}
        for item in rule["http"]["paths"]:
            backend = item["backend"]["service"]
            routes[item["path"]] = (item["pathType"], backend["name"], backend["port"]["number"])
        for path in ("/", "/api/movies", "/api/users", "/api/events", "/health"):
            with self.subTest(path=path):
                self.assertEqual(routes.get(path), ("Prefix", "proxy-service", 80))
        tls_hosts = [
            host
            for tls in ingress["spec"].get("tls", [])
            for host in tls.get("hosts", [])
        ]
        self.assertIn("cinemaabyss.example.com", tls_hosts)

    def test_top_level_manifests_use_the_owner_ghcr_repository(self):
        manifests = [
            path
            for path in KUBERNETES.rglob("*.yaml")
            if "helm" not in path.relative_to(KUBERNETES).parts
        ]
        image_references = []
        for path in manifests:
            for document in load_documents(path):
                stack = [document]
                while stack:
                    value = stack.pop()
                    if isinstance(value, dict):
                        for key, nested in value.items():
                            if key == "image" and isinstance(nested, str):
                                image_references.append((path, nested))
                            else:
                                stack.append(nested)
                    elif isinstance(value, list):
                        stack.extend(value)
        self.assertTrue(image_references)
        for path, image in image_references:
            with self.subTest(path=path, image=image):
                if image.startswith("ghcr.io/"):
                    self.assertTrue(image.startswith(IMAGE_PREFIX), image)
        self.assertFalse(
            any("ghcr.io/db-exp/" in image for _, image in image_references),
            "template image references must not remain",
        )
        project_images = {image.rsplit("/", 1)[-1] for _, image in image_references}
        for service in ("monolith", "movies-service", "events-service", "proxy-service"):
            with self.subTest(service=service):
                self.assertIn(f"{service}:latest", project_images)

    def test_dockerconfigsecret_is_safe_valid_template(self):
        secret = find_resource(
            KUBERNETES / "dockerconfigsecret.yaml", "Secret", "dockerconfigjson"
        )
        self.assertEqual(secret["type"], "kubernetes.io/dockerconfigjson")
        encoded = secret["data"][".dockerconfigjson"]
        config = json.loads(base64.b64decode(encoded, validate=True))
        self.assertIsInstance(config, dict)
        self.assertIsInstance(config.get("auths", {}), dict)
        self.assertNotIn("db-exp", encoded)
        self.assertFalse(re.search(r"ghp_|github_pat_|gho_", encoded))


if __name__ == "__main__":
    unittest.main()
