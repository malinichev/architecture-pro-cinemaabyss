import shutil
import subprocess
import unittest
from pathlib import Path

import yaml


ROOT = Path(__file__).resolve().parents[2]
KUBERNETES = ROOT / "src" / "kubernetes"
MANIFEST = KUBERNETES / "circuit-breaker-config.yaml"
HELM_CHART = KUBERNETES / "helm"
NAMESPACE = "cinemaabyss"
SERVICES = ("monolith", "movies-service")
HELM = shutil.which("helm")


def load_documents():
    if not MANIFEST.is_file():
        raise AssertionError(f"{MANIFEST.relative_to(ROOT)} does not exist")
    return [document for document in yaml.safe_load_all(MANIFEST.read_text(encoding="utf-8")) if document]


def destination_rules(documents):
    return [document for document in documents if document.get("kind") == "DestinationRule"]


class CircuitBreakerConfigTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.documents = load_documents()
        cls.rules = {
            document["spec"]["host"]: document
            for document in destination_rules(cls.documents)
        }

    def test_manifest_defines_destination_rules_for_both_services_in_cinemaabyss(self):
        self.assertEqual(set(self.rules), set(SERVICES))
        self.assertEqual(len(destination_rules(self.documents)), len(SERVICES))
        for document in self.documents:
            with self.subTest(kind=document.get("kind"), name=document.get("metadata", {}).get("name")):
                self.assertEqual(document.get("apiVersion"), "networking.istio.io/v1")
                self.assertEqual(document.get("kind"), "DestinationRule")
                self.assertEqual(document["metadata"].get("namespace"), NAMESPACE)
                self.assertIn(document["spec"]["host"], SERVICES)

    def test_connection_pool_limits_concurrent_connections_and_pending_requests(self):
        for service in SERVICES:
            with self.subTest(service=service):
                pool = self.rules[service]["spec"]["trafficPolicy"]["connectionPool"]
                self.assertEqual(pool["tcp"]["maxConnections"], 1)
                self.assertEqual(pool["http"]["http1MaxPendingRequests"], 1)
                self.assertEqual(pool["http"]["maxRequestsPerConnection"], 1)

    def test_outlier_detection_ejects_failing_upstream(self):
        for service in SERVICES:
            with self.subTest(service=service):
                outlier = self.rules[service]["spec"]["trafficPolicy"]["outlierDetection"]
                self.assertEqual(outlier["consecutive5xxErrors"], 1)
                self.assertEqual(outlier["interval"], "1s")
                self.assertEqual(outlier["baseEjectionTime"], "30s")
                self.assertEqual(outlier["maxEjectionPercent"], 100)

    @unittest.skipIf(HELM is None, "helm CLI is not installed")
    def test_destination_rule_hosts_are_services_rendered_by_helm_chart(self):
        result = subprocess.run(
            ["helm", "template", "cinemaabyss", str(HELM_CHART), "--namespace", NAMESPACE],
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        chart_services = {
            document["metadata"]["name"]
            for document in yaml.safe_load_all(result.stdout)
            if document and document.get("kind") == "Service"
        }
        for service in SERVICES:
            with self.subTest(service=service):
                self.assertIn(service, chart_services)


if __name__ == "__main__":
    unittest.main()
