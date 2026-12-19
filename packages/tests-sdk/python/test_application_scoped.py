"""Application-scoped Python SDK scenario (sync + async).

Creates an application and credential through the management API, drives the
gateway with the official SDK, then disables the application and verifies that
new requests are rejected.
"""

import asyncio
import json
import os
import unittest
import urllib.request
import uuid

from openai import AsyncOpenAI, OpenAI

BASE_URL = os.environ.get("GATEWAY_URL", "http://127.0.0.1:8199/v1")
API = BASE_URL.removesuffix("/v1")
PLATFORM_KEY = os.environ.get("GATEWAY_PLATFORM_KEY", "platform-key")
NER = os.environ.get("NER_ENABLED") == "true"

PII = {
    "person": "Tobias Klein",
    "email": "tobias.klein@example.com",
    "phone": "+91 98450 12345",
}


def admin(path: str, method: str = "GET", body: dict | None = None) -> dict:
    data = None if body is None else json.dumps(body).encode()
    request = urllib.request.Request(
        f"{API}{path}",
        data=data,
        method=method,
        headers={
            "Authorization": f"Bearer {PLATFORM_KEY}",
            "Content-Type": "application/json",
        },
    )
    with urllib.request.urlopen(request) as response:
        payload = response.read()
        return json.loads(payload) if payload else {}


def create_app(name: str) -> tuple[str, str]:
    created = admin(
        "/apps",
        "POST",
        {
            "appName": name,
            "environment": "development",
            "config": {
                "nerBackends": ["transformers"] if NER else [],
                "settings": {
                    "languages": ["en", "fa", "ar"],
                    "modelAccess": "allowlist",
                    "allowedModels": ["chat-normal", "chat-stream"],
                    "defaultModel": "chat-normal",
                    "streamingEnabled": True,
                    "restoreEnabled": True,
                    "nerMode": "restricted" if NER else "inherit",
                },
            },
        },
    )
    app_id = created["appId"]
    current = admin(f"/apps/{app_id}")
    admin(
        f"/apps/{app_id}/publish",
        "POST",
        {
            "expectedVersion": current["configVersion"],
            "config": {},
            "comment": "python sdk e2e",
        },
    )
    admin(f"/apps/{app_id}/lifecycle", "POST", {"action": "activate"})
    credential = admin(
        f"/apps/{app_id}/api-keys",
        "POST",
        {"name": "python-sdk", "scopes": ["proxy:use"], "expiresInDays": 1},
    )
    return app_id, credential["key"]


class ApplicationScopedPythonTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.app_id, cls.key = create_app(f"Python Scoped {uuid.uuid4()}")
        cls.client = OpenAI(
            base_url=BASE_URL,
            api_key=cls.key,
            max_retries=0,
            default_headers={"X-App-Id": cls.app_id},
        )

    @classmethod
    def tearDownClass(cls) -> None:
        try:
            admin(f"/apps/{cls.app_id}/lifecycle", "POST", {"action": "disable"})
            admin(f"/apps/{cls.app_id}", "DELETE")
        except Exception:
            pass

    def test_models_are_filtered(self) -> None:
        models = self.client.models.list()
        self.assertEqual(
            sorted(model.id for model in models.data),
            ["chat-normal", "chat-stream"],
        )

    def test_model_restriction(self) -> None:
        with self.assertRaises(Exception) as context:
            self.client.chat.completions.create(
                model="chat-json",
                messages=[{"role": "user", "content": "hello"}],
            )
        self.assertEqual(context.exception.status_code, 403)

    def test_chat_and_restoration(self) -> None:
        response = self.client.chat.completions.create(
            model="chat-normal",
            messages=[
                {
                    "role": "user",
                    "content": f"{PII['person']} {PII['email']} {PII['phone']}",
                }
            ],
        )
        content = response.choices[0].message.content or ""
        for value in PII.values():
            self.assertIn(value, content)
        self.assertEqual(response.object, "chat.completion")

    def test_streaming(self) -> None:
        stream = self.client.chat.completions.create(
            model="chat-stream",
            messages=[{"role": "user", "content": PII["email"]}],
            stream=True,
        )
        content = ""
        for chunk in stream:
            if chunk.choices and chunk.choices[0].delta.content:
                content += chunk.choices[0].delta.content
        self.assertIn(PII["email"], content)

    def test_disabled_application_rejects_requests(self) -> None:
        admin(f"/apps/{self.app_id}/lifecycle", "POST", {"action": "disable"})
        with self.assertRaises(Exception) as context:
            self.client.models.list()
        self.assertEqual(context.exception.status_code, 403)
        admin(f"/apps/{self.app_id}/lifecycle", "POST", {"action": "enable"})


class ApplicationScopedAsyncTests(unittest.IsolatedAsyncioTestCase):
    async def test_async_client_with_application_scope(self) -> None:
        app_id, key = create_app(f"Python Async {uuid.uuid4()}")
        client = AsyncOpenAI(
            base_url=BASE_URL,
            api_key=key,
            max_retries=0,
            default_headers={"X-App-Id": app_id},
        )
        try:
            response = await client.chat.completions.create(
                model="chat-normal",
                messages=[{"role": "user", "content": PII["email"]}],
            )
            self.assertIn(
                PII["email"], response.choices[0].message.content or ""
            )
            stream = await client.chat.completions.create(
                model="chat-stream",
                messages=[{"role": "user", "content": PII["person"]}],
                stream=True,
            )
            content = ""
            async for chunk in stream:
                if chunk.choices and chunk.choices[0].delta.content:
                    content += chunk.choices[0].delta.content
            self.assertIn(PII["person"], content)
        finally:
            await client.close()
            try:
                admin(f"/apps/{app_id}/lifecycle", "POST", {"action": "disable"})
                admin(f"/apps/{app_id}", "DELETE")
            except Exception:
                pass


if __name__ == "__main__":
    unittest.main()
