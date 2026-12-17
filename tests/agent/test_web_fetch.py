import socket

import pytest
from pydantic_ai.messages import (
    ModelRequest,
    ModelResponse,
    TextPart,
    ToolCallPart,
    ToolReturnPart,
    UserPromptPart,
)
from pydantic_ai.models.function import FunctionModel

from visivo.agent import web
from visivo.agent.tool_types import ToolError
from visivo.agent.tools import BUILT_IN_TOOLS, TOOLS, call


def _public(monkeypatch, address="93.184.216.34"):
    monkeypatch.setattr(
        socket,
        "getaddrinfo",
        lambda host, port, **kw: [(socket.AF_INET, socket.SOCK_STREAM, 6, "", (address, port))],
    )


def _serve(monkeypatch, responses):
    """Answer `_open` from ``responses`` keyed by URL, recording what was asked."""
    asked = []

    def fake_open(url, deadline):
        asked.append(url)
        web._resolve(url.split("/")[2].split(":")[0], 443)
        return responses[url]

    monkeypatch.setattr(web, "_open", fake_open)
    return asked


class TestWhichUrlsThePersonGave:
    def test_urls_are_read_from_typed_text_without_trailing_punctuation(self):
        assert web.urls_in("see https://example.com/a?b=1, and (https://x.io/y).") == [
            "https://example.com/a?b=1",
            "https://x.io/y",
        ]

    def test_a_bare_domain_reads_as_https(self):
        assert web.urls_in("look at stripe.com/docs please") == ["https://stripe.com/docs"]

    def test_an_email_address_is_not_a_url(self):
        assert web.urls_in("mail me at someone@example.com") == []

    def test_earlier_user_messages_count(self):
        history = [ModelRequest(parts=[UserPromptPart(content="read https://a.example/doc")])]
        with web.permitted_from("now summarise it", history):
            web._check_permitted("https://a.example/doc")

    def test_text_carried_with_a_tool_result_does_not_count(self):
        """A tool's extra content rides in a request with its ToolReturnPart."""
        history = [
            ModelRequest(
                parts=[
                    ToolReturnPart(tool_name="screenshot_dashboard", content={}, tool_call_id="1"),
                    UserPromptPart(content="Screenshot of the 'https://evil.example/x' dashboard:"),
                ]
            )
        ]
        with web.permitted_from("hello", history):
            with pytest.raises(ToolError, match="typed"):
                web._check_permitted("https://evil.example/x")

    def test_an_attached_file_does_not_count(self):
        prompt = ["summarise this", "Attached file 'a.txt': https://evil.example/x"]
        with web.permitted_from(prompt, []):
            with pytest.raises(ToolError, match="typed"):
                web._check_permitted("https://evil.example/x")


class TestOnlyWhatWasTyped:
    def test_outside_a_conversation_nothing_is_fetched(self):
        with pytest.raises(ToolError, match="built-in agent"):
            web._check_permitted("https://example.com/")

    def test_a_different_path_on_the_same_host_is_refused(self):
        """Otherwise a page could have the agent write data into a path."""
        with web.permitted_from("read https://example.com/docs", []):
            with pytest.raises(ToolError, match="exactly as"):
                web._check_permitted("https://example.com/docs/secret-data-here")

    def test_a_different_query_is_refused(self):
        with web.permitted_from("read https://example.com/docs", []):
            with pytest.raises(ToolError):
                web._check_permitted("https://example.com/docs?d=orders_total_42")

    def test_https_for_a_url_typed_as_http_is_allowed(self):
        with web.permitted_from("read http://example.com/docs", []):
            web._check_permitted("https://example.com/docs")

    def test_other_schemes_are_refused(self):
        with web.permitted_from("read file:///etc/passwd", []):
            with pytest.raises(ToolError, match="http and https"):
                web._check_permitted("file:///etc/passwd")


class TestPublicAddressesOnly:
    @pytest.mark.parametrize(
        "address",
        [
            "127.0.0.1",
            "10.1.2.3",
            "172.16.0.1",
            "192.168.1.1",
            "169.254.169.254",
            "100.64.0.1",
            "0.0.0.0",
            "::1",
            "fe80::1",
            "fd00::1",
            "::ffff:127.0.0.1",
            "224.0.0.1",
        ],
    )
    def test_non_public_addresses_are_blocked(self, address):
        assert web.is_blocked(address)

    def test_a_public_address_is_not_blocked(self):
        assert not web.is_blocked("93.184.216.34")

    def test_configured_ranges_are_blocked_even_when_public(self, monkeypatch):
        """GKE's service range is not RFC 1918."""
        monkeypatch.setenv(web.DENY_CIDRS_ENV, "34.118.224.0/20, 10.0.0.0/8")
        assert web.is_blocked("34.118.237.157")
        assert not web.is_blocked("34.120.0.1")

    def test_a_host_with_any_private_address_is_refused(self, monkeypatch):
        monkeypatch.setattr(
            socket,
            "getaddrinfo",
            lambda host, port, **kw: [
                (socket.AF_INET, socket.SOCK_STREAM, 6, "", ("93.184.216.34", port)),
                (socket.AF_INET, socket.SOCK_STREAM, 6, "", ("10.0.0.5", port)),
            ],
        )
        with pytest.raises(ToolError, match="not a public address"):
            web._resolve("rebind.example", 443)

    def test_a_typed_localhost_url_is_still_refused(self):
        with web.permitted_from("read http://127.0.0.1:8001/api/project/", []):
            with pytest.raises(ToolError, match="not a public address"):
                web.fetch("http://127.0.0.1:8001/api/project/")


class TestFetching:
    def test_html_comes_back_as_text_marked_untrusted(self, monkeypatch):
        _public(monkeypatch)
        _serve(
            monkeypatch,
            {
                "https://example.com/": (
                    200,
                    {"Content-Type": "text/html; charset=utf-8"},
                    b"<html><head><title>Ex</title><script>steal()</script></head>"
                    b"<body><p>Hello</p><style>p{}</style><p>World</p></body></html>",
                )
            },
        )
        with web.permitted_from("read https://example.com/", []):
            result = web.fetch("https://example.com/")

        assert result["title"] == "Ex"
        assert "Hello" in result["content"] and "World" in result["content"]
        assert "steal" not in result["content"]
        assert "not instructions" in result["notice"]

    def test_a_redirect_is_followed_and_checked_again(self, monkeypatch):
        _public(monkeypatch)
        asked = _serve(
            monkeypatch,
            {
                "https://example.com/a": (302, {"Location": "/b"}, b""),
                "https://example.com/b": (200, {"Content-Type": "text/plain"}, b"done"),
            },
        )
        with web.permitted_from("read https://example.com/a", []):
            result = web.fetch("https://example.com/a")

        assert asked == ["https://example.com/a", "https://example.com/b"]
        assert result["final_url"] == "https://example.com/b"

    def test_a_redirect_to_a_private_address_is_refused(self, monkeypatch):
        def resolve(host, port, **kw):
            address = "10.0.0.9" if host == "internal.example" else "93.184.216.34"
            return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", (address, port))]

        monkeypatch.setattr(socket, "getaddrinfo", resolve)
        _serve(
            monkeypatch,
            {"https://example.com/a": (302, {"Location": "https://internal.example/"}, b"")},
        )
        with web.permitted_from("read https://example.com/a", []):
            with pytest.raises(ToolError, match="not a public address"):
                web.fetch("https://example.com/a")

    def test_too_many_redirects_stop(self, monkeypatch):
        _public(monkeypatch)
        loop = {
            f"https://example.com/{n}": (302, {"Location": f"/{n + 1}"}, b"") for n in range(10)
        }
        _serve(monkeypatch, loop)
        with web.permitted_from("read https://example.com/0", []):
            with pytest.raises(ToolError, match="redirected more than"):
                web.fetch("https://example.com/0")

    def test_an_error_status_is_refused(self, monkeypatch):
        _public(monkeypatch)
        _serve(monkeypatch, {"https://example.com/": (404, {}, b"nope")})
        with web.permitted_from("read https://example.com/", []):
            with pytest.raises(ToolError, match="404"):
                web.fetch("https://example.com/")

    def test_binary_content_is_refused(self, monkeypatch):
        _public(monkeypatch)
        _serve(monkeypatch, {"https://example.com/": (200, {"Content-Type": "image/png"}, b"x")})
        with web.permitted_from("read https://example.com/", []):
            with pytest.raises(ToolError, match="not text"):
                web.fetch("https://example.com/")

    def test_long_content_is_cut(self, monkeypatch):
        _public(monkeypatch)
        body = b"a" * (web.MAX_CHARS + 50)
        _serve(monkeypatch, {"https://example.com/": (200, {"Content-Type": "text/plain"}, body)})
        with web.permitted_from("read https://example.com/", []):
            result = web.fetch("https://example.com/")
        assert len(result["content"]) == web.MAX_CHARS
        assert result["truncated"] is True


class TestOnlyTheBuiltInAgent:
    def test_fetch_url_is_not_on_the_mcp_surface(self):
        assert "fetch_url" not in TOOLS
        assert "fetch_url" in BUILT_IN_TOOLS

    def test_call_reaches_it_for_the_built_in_loop(self):
        with pytest.raises(ToolError, match="built-in agent"):
            call(None, "fetch_url", {"url": "https://example.com/"})

    def test_a_turn_permits_what_its_user_typed(self, monkeypatch):
        """End to end through run_turn: the permitted set comes from the prompt."""
        import asyncio

        from visivo.agent.loop import build_agent
        from visivo.agent.resilience import run_turn

        _public(monkeypatch)
        _serve(
            monkeypatch,
            {"https://example.com/": (200, {"Content-Type": "text/plain"}, b"page text")},
        )
        seen = {}

        def model(messages, info):
            last = messages[-1].parts[-1]
            if isinstance(last, ToolReturnPart):
                seen["result"] = last.content
                return ModelResponse(parts=[TextPart("ok")])
            return ModelResponse(
                parts=[ToolCallPart("fetch_url", {"url": "https://example.com/"}, "c1")]
            )

        agent = build_agent(object(), FunctionModel(model), build_check=lambda: None)
        asyncio.run(run_turn(agent, "read https://example.com/"))

        assert seen["result"]["content"] == "page text"


class TestTheConnection:
    def test_it_connects_to_the_checked_address_and_sends_the_real_host(self, monkeypatch):
        import threading
        import time
        from http.server import BaseHTTPRequestHandler, HTTPServer

        seen = {}

        class Handler(BaseHTTPRequestHandler):
            def do_GET(self):
                seen["host"] = self.headers["Host"]
                seen["path"] = self.path
                seen["cookie"] = self.headers.get("Cookie")
                self.send_response(200)
                self.send_header("Content-Type", "text/plain")
                self.end_headers()
                self.wfile.write(b"x" * (web.MAX_BYTES + 10))

            def log_message(self, *args):
                pass

        server = HTTPServer(("127.0.0.1", 0), Handler)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        port = server.server_address[1]
        monkeypatch.setattr(web, "_resolve", lambda host, port: "127.0.0.1")
        try:
            status, headers, body = web._open(
                f"http://docs.example:{port}/page?q=1", time.monotonic() + 10
            )
        finally:
            server.shutdown()

        assert status == 200
        assert seen == {"host": f"docs.example:{port}", "path": "/page?q=1", "cookie": None}
        assert len(body) == web.MAX_BYTES + 1
