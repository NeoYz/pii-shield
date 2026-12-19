"""Official OpenAI Python SDK against the PII Shield gateway (sync + async).

Requires the API (8199) and the controlled upstream (9100):
    bash run-e2e.sh
"""

import asyncio
import json
import os
import unittest
import urllib.request

from openai import AsyncOpenAI, OpenAI

BASE_URL = os.environ.get("GATEWAY_URL", "http://127.0.0.1:8199/v1")
API_KEY = os.environ.get("GATEWAY_API_KEY", "test-key")
UPSTREAM = os.environ.get("UPSTREAM_URL", "http://127.0.0.1:9100")

PII = {
    "person": "Rahul Sharma",
    "email": "rahul.sharma@example.com",
    "phone": "+91 98450 12345",
}


def reset_capture() -> None:
    urllib.request.urlopen(
        urllib.request.Request(f"{UPSTREAM}/__reset", method="POST")
    ).read()


def capture() -> str:
    return urllib.request.urlopen(f"{UPSTREAM}/__capture").read().decode()


class SyncClientTests(unittest.TestCase):
    def setUp(self) -> None:
        self.client = OpenAI(base_url=BASE_URL, api_key=API_KEY, max_retries=0)

    def test_models(self) -> None:
        models = self.client.models.list()
        self.assertTrue(models.data)
        for model in models.data:
            self.assertEqual(model.object, "model")
            self.assertIsInstance(model.created, int)

    def test_chat_restores_pii(self) -> None:
        reset_capture()
        response = self.client.chat.completions.create(
            model="chat-normal",
            messages=[
                {
                    "role": "user",
                    "content": f"I am {PII['person']}, {PII['email']}, {PII['phone']}",
                }
            ],
        )
        content = response.choices[0].message.content or ""
        for value in PII.values():
            self.assertIn(value, content)
        self.assertEqual(response.object, "chat.completion")
        self.assertIsInstance(response.created, int)
        self.assertEqual(response.choices[0].message.role, "assistant")
        upstream = capture()
        for value in PII.values():
            self.assertNotIn(value, upstream)

    def test_streaming(self) -> None:
        stream = self.client.chat.completions.create(
            model="chat-stream",
            messages=[{"role": "user", "content": f"{PII['person']} {PII['email']}"}],
            stream=True,
        )
        content = ""
        for chunk in stream:
            if chunk.choices and chunk.choices[0].delta.content:
                content += chunk.choices[0].delta.content
        self.assertIn(PII["person"], content)
        self.assertIn(PII["email"], content)

    def test_tool_arguments_remain_anonymized(self) -> None:
        response = self.client.chat.completions.create(
            model="chat-tool",
            messages=[{"role": "user", "content": f"Contact {PII['email']}"}],
            tools=[
                {
                    "type": "function",
                    "function": {
                        "name": "lookup_contact",
                        "parameters": {
                            "type": "object",
                            "properties": {"email": {"type": "string"}},
                        },
                    },
                }
            ],
        )
        call = response.choices[0].message.tool_calls[0]
        self.assertIn("{{PII_", call.function.arguments)
        self.assertNotIn(PII["email"], call.function.arguments)

    def test_structured_output(self) -> None:
        response = self.client.chat.completions.create(
            model="chat-json",
            messages=[{"role": "user", "content": f"Name: {PII['person']}"}],
            response_format={"type": "json_object"},
        )
        parsed = json.loads(response.choices[0].message.content or "{}")
        self.assertIn(PII["person"], parsed["answer"])
        self.assertIn(PII["person"], parsed["nested"]["note"])

    def test_invalid_api_key(self) -> None:
        bad = OpenAI(base_url=BASE_URL, api_key="wrong-key", max_retries=0)
        with self.assertRaises(Exception) as context:
            bad.chat.completions.create(
                model="chat-normal",
                messages=[{"role": "user", "content": "hello"}],
            )
        self.assertEqual(context.exception.status_code, 401)

    def test_unsupported_parameter(self) -> None:
        with self.assertRaises(Exception) as context:
            self.client.chat.completions.create(
                model="chat-normal",
                messages=[{"role": "user", "content": "hello"}],
                extra_body={"modalities": ["text"]},
            )
        self.assertEqual(context.exception.status_code, 400)

    def test_unknown_model(self) -> None:
        with self.assertRaises(Exception) as context:
            self.client.chat.completions.create(
                model="does-not-exist",
                messages=[{"role": "user", "content": "hello"}],
            )
        self.assertEqual(context.exception.status_code, 404)

    def test_rate_limit_and_server_error(self) -> None:
        with self.assertRaises(Exception) as rate:
            self.client.chat.completions.create(
                model="chat-rate-limit",
                messages=[{"role": "user", "content": "hello"}],
            )
        self.assertEqual(rate.exception.status_code, 429)

        with self.assertRaises(Exception) as server:
            self.client.chat.completions.create(
                model="chat-server-error",
                messages=[{"role": "user", "content": "hello"}],
            )
        self.assertEqual(server.exception.status_code, 502)


class AsyncClientTests(unittest.IsolatedAsyncioTestCase):
    async def test_async_chat_and_stream(self) -> None:
        client = AsyncOpenAI(base_url=BASE_URL, api_key=API_KEY, max_retries=0)
        response = await client.chat.completions.create(
            model="chat-normal",
            messages=[{"role": "user", "content": f"I am {PII['person']}"}],
        )
        self.assertIn(PII["person"], response.choices[0].message.content or "")

        stream = await client.chat.completions.create(
            model="chat-stream",
            messages=[{"role": "user", "content": f"{PII['email']}"}],
            stream=True,
        )
        content = ""
        async for chunk in stream:
            if chunk.choices and chunk.choices[0].delta.content:
                content += chunk.choices[0].delta.content
        self.assertIn(PII["email"], content)
        await client.close()


if __name__ == "__main__":
    unittest.main()
