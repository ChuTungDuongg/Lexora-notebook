"""Deterministic mock AI provider for Day 05 / Sprint 1 verification.

Strictly offline and local: never makes external HTTP calls, never uses API keys,
and tracks exact invocation counts per operation_id and attempt_id for independent
QA auditing (C3, C7, C9, C11, C19).
"""

from __future__ import annotations

import threading
import time
from dataclasses import dataclass, field
from typing import Literal

ProviderBehavior = Literal[
    "success",
    "disconnect_after_dispatch",
    "partial_then_disconnect",
    "provider_error_no_usage",
    "delayed_success",
]


@dataclass(frozen=True)
class MockScenario:
    """Server/test-controlled deterministic execution script for an operation."""

    behavior: ProviderBehavior = "success"
    actual_tokens: int | None = None
    partial_tokens: int = 0
    delay_seconds: float = 0.0
    output_text: str | None = None
    error_code: str = "PROVIDER_DISCONNECTED"
    error_message: str = "Kết nối tới AI Gateway mô phỏng bị gián đoạn sau khi đã gửi yêu cầu."
    cumulative_steps: tuple[int, ...] = ()


@dataclass(frozen=True)
class ProviderDispatchResult:
    """Outcome returned to AiGatewayService across the dispatch boundary."""

    outcome: Literal["completed", "unknown_disconnect", "failed_no_usage"]
    attempt_id: str
    event_id: str | None = None
    actual_tokens: int = 0
    partial_tokens: int = 0
    output_text: str = ""
    error_code: str | None = None
    error_message: str | None = None
    is_simulated: bool = True
    cumulative_steps: tuple[int, ...] = ()


@dataclass
class ProviderCallRecord:
    operation_id: str
    attempt_id: str
    model: str
    operation_type: str
    max_tokens: int
    timestamp: int


class MockAiProvider:
    """Thread-safe deterministic mock provider with per-operation/attempt call counters."""

    def __init__(self) -> None:
        self._lock = threading.RLock()
        self._scenarios_by_idempotency: dict[str, MockScenario] = {}
        self._scenarios_by_version: dict[str, MockScenario] = {}
        self._default_scenario = MockScenario(behavior="success")
        self._calls: list[ProviderCallRecord] = []
        self._dispatch_barrier: threading.Barrier | None = None

    def set_scenario_for_key(self, idempotency_key: str, scenario: MockScenario) -> None:
        with self._lock:
            self._scenarios_by_idempotency[idempotency_key] = scenario

    def set_scenario_for_version(self, document_version_id: str, scenario: MockScenario) -> None:
        with self._lock:
            self._scenarios_by_version[document_version_id] = scenario

    def set_default_scenario(self, scenario: MockScenario) -> None:
        with self._lock:
            self._default_scenario = scenario

    def set_dispatch_barrier(self, barrier: threading.Barrier | None) -> None:
        with self._lock:
            self._dispatch_barrier = barrier

    def clear_scenarios(self) -> None:
        with self._lock:
            self._scenarios_by_idempotency.clear()
            self._scenarios_by_version.clear()
            self._default_scenario = MockScenario(behavior="success")
            self._dispatch_barrier = None

    def reset_calls(self) -> None:
        with self._lock:
            self._calls.clear()

    def call_count(
        self,
        *,
        operation_id: str | None = None,
        attempt_id: str | None = None,
    ) -> int:
        with self._lock:
            return sum(
                1
                for item in self._calls
                if (operation_id is None or item.operation_id == operation_id)
                and (attempt_id is None or item.attempt_id == attempt_id)
            )

    def calls_snapshot(self) -> list[ProviderCallRecord]:
        with self._lock:
            return list(self._calls)

    def _resolve_scenario(
        self,
        *,
        idempotency_key: str,
        document_version_id: str,
    ) -> MockScenario:
        with self._lock:
            if idempotency_key in self._scenarios_by_idempotency:
                return self._scenarios_by_idempotency[idempotency_key]
            if document_version_id in self._scenarios_by_version:
                return self._scenarios_by_version[document_version_id]
            return self._default_scenario

    def dispatch(
        self,
        *,
        operation_id: str,
        attempt_id: str,
        idempotency_key: str,
        document_version_id: str,
        operation_type: str,
        model: str,
        model_label: str,
        document_title: str,
        page_count: int,
        prompt: str,
        scope: str,
        held_tokens: int,
        allow_over_hold: bool = False,
    ) -> ProviderDispatchResult:
        """Execute a deterministic mock AI call outside any SQL transaction."""
        scenario = self._resolve_scenario(
            idempotency_key=idempotency_key,
            document_version_id=document_version_id,
        )
        with self._lock:
            self._calls.append(
                ProviderCallRecord(
                    operation_id=operation_id,
                    attempt_id=attempt_id,
                    model=model,
                    operation_type=operation_type,
                    max_tokens=held_tokens,
                    timestamp=int(time.time()),
                )
            )
            barrier = self._dispatch_barrier

        if barrier is not None:
            barrier.wait()

        if scenario.delay_seconds > 0:
            time.sleep(scenario.delay_seconds)

        if scenario.behavior == "disconnect_after_dispatch":
            return ProviderDispatchResult(
                outcome="unknown_disconnect",
                attempt_id=attempt_id,
                error_code=scenario.error_code,
                error_message=scenario.error_message,
            )

        if scenario.behavior == "partial_then_disconnect":
            return ProviderDispatchResult(
                outcome="unknown_disconnect",
                attempt_id=attempt_id,
                event_id=f"evt_{attempt_id}_partial",
                partial_tokens=max(0, int(scenario.partial_tokens)),
                error_code=scenario.error_code,
                error_message=scenario.error_message,
            )

        if scenario.behavior == "provider_error_no_usage":
            return ProviderDispatchResult(
                outcome="failed_no_usage",
                attempt_id=attempt_id,
                error_code=scenario.error_code or "PROVIDER_REJECTED_PRE_EXECUTION",
                error_message=scenario.error_message
                or "AI Gateway mô phỏng từ chối trước khi xử lý (0 token tiêu thụ).",
            )

        # Deterministic token calculation when no explicit scenario override is set.
        if scenario.actual_tokens is not None:
            actual = max(0, int(scenario.actual_tokens))
        elif operation_type == "translate":
            # Deterministic formula based on page_count, bounded by held_tokens unless subsidy allows over-hold.
            default_calc = max(400, min(12_000, max(1, page_count) * 450))
            actual = default_calc if allow_over_hold else min(held_tokens, default_calc)
        else:
            prompt_weight = max(120, min(2_400, 200 + len(prompt.strip()) * 4))
            actual = prompt_weight if allow_over_hold else min(held_tokens, prompt_weight)

        if not allow_over_hold and actual > held_tokens:
            actual = held_tokens

        output = scenario.output_text or self._build_simulated_output(
            operation_type=operation_type,
            model_label=model_label,
            document_title=document_title,
            page_count=page_count,
            scope=scope,
            actual_tokens=actual,
        )
        return ProviderDispatchResult(
            outcome="completed",
            attempt_id=attempt_id,
            event_id=f"evt_{attempt_id}_final",
            actual_tokens=actual,
            output_text=output,
            cumulative_steps=scenario.cumulative_steps,
        )

    @staticmethod
    def _build_simulated_output(
        *,
        operation_type: str,
        model_label: str,
        document_title: str,
        page_count: int,
        scope: str,
        actual_tokens: int,
    ) -> str:
        if operation_type == "translate":
            return (
                f"[Mô phỏng AI Gateway — chưa kết nối LLM thật] "
                f"Đã hoàn tất lượt dịch thử ({model_label}) cho tài liệu “{document_title}” "
                f"({page_count} trang, phạm vi: {scope}). "
                f"Tiêu thụ xác thực qua sổ token: {actual_tokens:,} token."
            )
        return (
            f"[Mô phỏng AI Gateway — chưa kết nối LLM thật] "
            f"Phản hồi thử nghiệm ({model_label}) trên tài liệu “{document_title}” "
            f"(phạm vi: {scope}). "
            f"Giao dịch sổ token đã chốt thực tế {actual_tokens:,} token; chưa gọi API AI trả phí."
        )
