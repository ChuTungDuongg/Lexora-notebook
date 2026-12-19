"use client";
import { useState } from "react";
import { LockKeyhole } from "lucide-react";
import { Badge, Select } from "@/components/ui";
import { type AuthMeResponse, type UserWorkspaceResponse, type UserQuotaResponse, type AiOperationItem } from "@/lib/api";
import { useLocale } from "@/lib/i18n";
import { workspaceText } from "@/lib/workspace-copy";
import { formatTimestamp } from "@/lib/utils";
import { SegmentedBarCard, TickBarMetric } from "../admin/OpsCharts";
export function AccountQuotaPanel({session,workspaceData,quota,usageHistory,selectedModel,setSelectedModel}: {
 session: AuthMeResponse; workspaceData: UserWorkspaceResponse; quota: UserQuotaResponse|null; usageHistory: AiOperationItem[]; selectedModel:string; setSelectedModel:(value:string)=>void;
}) {
 const {locale}=useLocale(); const t=(text:string)=>workspaceText(locale,text);
 const [expandedUsageOpId,setExpandedUsageOpId]=useState<string|null>(null);
 return (<div className="mx-auto max-w-3xl space-y-5">
                <div>
                  <h1 className="text-2xl font-semibold tracking-tight text-ink">
                    {locale === "vi"
                      ? t("Tài khoản & hạn mức")
                      : "Account & Quota"}
                  </h1>
                  <p className="mt-1 text-xs text-ink-secondary">
                    {locale === "vi"
                      ? "Danh tính và phạm vi tài nguyên luôn được xác minh phía máy chủ."
                      : "Identity and resource scope are strictly verified server-side."}
                  </p>
                </div>

                <div className="divide-y divide-border rounded-2xl border border-border bg-surface">
                  <div className="p-5">
                    <h2 className="text-sm font-semibold text-ink">
                      {locale === "vi"
                        ? "Thông tin định danh"
                        : "Verified Identity"}
                    </h2>
                    <dl className="mt-3 grid grid-cols-1 gap-3 text-xs sm:grid-cols-2">
                      <div>
                        <dt className="text-ink-muted">
                          {locale === "vi" ? "Họ tên" : "Display name"}
                        </dt>
                        <dd className="mt-0.5 font-semibold text-ink">
                          {session.user.display_name}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-ink-muted">Email</dt>
                        <dd className="mt-0.5 font-mono text-ink">
                          {session.user.email}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-ink-muted">
                          {locale === "vi" ? "Mã định danh" : "Account ID"}
                        </dt>
                        <dd className="mt-0.5 font-mono text-ink">
                          {session.user.id}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-ink-muted">
                          {locale === "vi" ? "Gói dịch vụ" : "Plan"}
                        </dt>
                        <dd className="mt-0.5">
                          <Badge>{workspaceData.plan.name}</Badge>
                        </dd>
                      </div>
                    </dl>
                  </div>

                  <div className="p-5 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h2 className="text-sm font-semibold text-ink">
                          {locale === "vi"
                            ? `Sổ Token & Hạn mức — Gói ${workspaceData.plan.name}`
                            : `Token Ledger — ${workspaceData.plan.name} Plan`}
                        </h2>
                        {quota ? (
                          <p className="mt-0.5 font-mono text-[11px] text-ink-muted">
                            {locale === "vi"
                              ? `Kỳ ${quota.billing_period} · Cấp lại vào ${formatTimestamp(quota.reset_at, locale)}`
                              : `Period ${quota.billing_period} · Resets ${formatTimestamp(quota.reset_at, locale)}`}
                          </p>
                        ) : null}
                      </div>
                      <Badge
                        tone={
                          quota && !quota.can_use_ai ? "warning" : "default"
                        }
                      >
                        {locale === "vi"
                          ? "Sổ token trực tiếp"
                          : "Live Token Ledger"}
                      </Badge>
                    </div>

                    <p
                      className="rounded-xl border border-border bg-surface-muted px-3.5 py-2.5 text-xs font-medium text-ink"
                      data-testid="account-quota-summary"
                    >
                      {quota
                        ? (locale === "vi" ? quota.status_summary_vi : `${quota.settled_tokens.toLocaleString("en-US")} / ${quota.plan_tokens.toLocaleString("en-US")} tokens used · ${quota.available_tokens.toLocaleString("en-US")} available`)
                        : `${workspaceData.plan.used_tokens.toLocaleString("vi-VN")} / ${workspaceData.plan.tokens.toLocaleString("vi-VN")} token / tháng`}
                    </p>

                    <progress
                      className="lx-quota"
                      aria-label="Hạn mức token kỳ hiện tại"
                      max={quota?.plan_tokens ?? workspaceData.plan.tokens}
                      value={
                        quota
                          ? quota.settled_tokens + quota.held_tokens
                          : workspaceData.plan.used_tokens
                      }
                    />

                    {quota ? (
                      <div className="grid gap-3 md:grid-cols-2">
                        <TickBarMetric
                          title={locale === "vi" ? "Tỷ lệ token khả dụng" : "Available token ratio"}
                          valueLabel={
                            quota.plan_tokens > 0
                              ? `${Math.round((quota.available_tokens / quota.plan_tokens) * 100)}%`
                              : "0%"
                          }
                          sublabel={`${quota.available_tokens.toLocaleString("vi-VN")} / ${quota.plan_tokens.toLocaleString("vi-VN")}`}
                          ratio={quota.plan_tokens > 0 ? quota.available_tokens / quota.plan_tokens : 0}
                          accentColor="#2563EB"
                        />
                        <SegmentedBarCard
                          title={locale === "vi" ? "Phân bổ sổ token kỳ này" : "Current token ledger"}
                          unit="token"
                          segments={[
                            { label: locale === "vi" ? "Khả dụng" : "Available", value: quota.available_tokens, color: "#2563EB" },
                            { label: locale === "vi" ? "Đã chốt" : "Settled", value: quota.settled_tokens, color: "#10B981" },
                            { label: locale === "vi" ? "Đang giữ" : "Held", value: quota.held_tokens, color: "#F59E0B" },
                          ]}
                        />
                      </div>
                    ) : null}

                    {quota ? (
                      <dl className="grid grid-cols-2 gap-2.5 text-xs sm:grid-cols-4">
                        <div className="rounded-xl border border-border bg-surface-muted p-3">
                          <dt className="text-[11px] text-ink-muted">
                            {locale === "vi" ? "Đã chốt" : "Settled"}
                          </dt>
                          <dd className="mt-1 font-mono font-semibold text-ink">
                            {quota.settled_tokens.toLocaleString("vi-VN")}
                          </dd>
                        </div>
                        <div className="rounded-xl border border-border bg-surface-muted p-3">
                          <dt className="text-[11px] text-ink-muted">
                            {locale === "vi" ? "Đang giữ" : "Held"}
                          </dt>
                          <dd className="mt-1 font-mono font-semibold text-warning">
                            {quota.held_tokens.toLocaleString("vi-VN")}
                          </dd>
                        </div>
                        <div className="rounded-xl border border-border bg-surface-muted p-3">
                          <dt className="text-[11px] text-ink-muted">
                            {locale === "vi" ? "Khả dụng" : "Available"}
                          </dt>
                          <dd className="mt-1 font-mono font-semibold text-primary">
                            {quota.available_tokens.toLocaleString("vi-VN")}
                          </dd>
                        </div>
                        <div className="rounded-xl border border-border bg-surface-muted p-3">
                          <dt className="text-[11px] text-ink-muted">
                            {locale === "vi"
                              ? "Lexora hỗ trợ"
                              : "Lexora subsidy"}
                          </dt>
                          <dd className="mt-1 font-mono font-semibold text-ink">
                            {quota.subsidized_tokens.toLocaleString("vi-VN")}
                          </dd>
                        </div>
                      </dl>
                    ) : null}

                    {/* Separate PDF Upload Counter & Sub-Buckets */}
                    {quota ? (
                      <div className="grid grid-cols-1 gap-2.5 text-xs sm:grid-cols-3">
                        <div className="rounded-xl border border-border bg-canvas/50 p-3">
                          <p className="text-[11px] text-ink-muted">
                            {locale === "vi"
                              ? "Lượt tải PDF kỳ này (tách biệt)"
                              : "PDF uploads (separate)"}
                          </p>
                          <p className="mt-1 font-mono font-semibold text-ink">
                            {quota.upload_usage.upload_limit !== null
                              ? `${quota.upload_usage.used_uploads} / ${quota.upload_usage.upload_limit} PDF`
                              : `${quota.upload_usage.used_uploads} PDF`}
                          </p>
                        </div>
                        <div className="rounded-xl border border-border bg-canvas/50 p-3">
                          <p className="text-[11px] text-ink-muted">
                            Lexora AI Pro
                          </p>
                          <p className="mt-1 font-mono font-semibold text-ink">
                            {quota.pro.available.toLocaleString("vi-VN")} /{" "}
                            {quota.pro.granted.toLocaleString("vi-VN")}
                          </p>
                        </div>
                        <div className="rounded-xl border border-border bg-canvas/50 p-3">
                          <p className="text-[11px] text-ink-muted">
                            Lexora AI Ultra
                          </p>
                          <p className="mt-1 font-mono font-semibold text-ink">
                            {quota.ultra.available.toLocaleString("vi-VN")} /{" "}
                            {quota.ultra.granted.toLocaleString("vi-VN")}
                          </p>
                        </div>
                      </div>
                    ) : null}

                    {quota &&
                    (!quota.can_use_ai || !quota.can_upload_new_pdf) ? (
                      <div
                        role="status"
                        className="rounded-xl border border-warning/35 bg-warning-bg p-3 text-xs text-warning"
                      >
                        <p className="font-semibold">
                          {!quota.can_use_ai
                            ? locale === "vi"
                              ? "Đã hết token khả dụng trong kỳ này."
                              : "Token quota exhausted for this period."
                            : locale === "vi"
                              ? "Đã dùng đủ lượt tải PDF gói Free trong kỳ này (vẫn hỏi đáp AI được trên PDF cũ)."
                              : "Free PDF upload limit reached (AI Q&A still available on existing PDFs)."}
                        </p>
                        <p className="mt-1 text-ink">
                          {locale === "vi"
                            ? `Bạn vẫn đọc được toàn bộ tài liệu PDF cũ. Kỳ cấp lại tiếp theo: ${formatTimestamp(quota.reset_at, locale)}. Các gói tham khảo: Plus (800.000), Pro (2.000.000), Ultra (10.000.000) — thanh toán chưa kích hoạt trong P0.`
                            : `Existing PDFs remain readable. Next reset: ${formatTimestamp(quota.reset_at, locale)}.`}
                        </p>
                      </div>
                    ) : null}

                    <Select
                      label={t("Mô hình AI")}
                      value={selectedModel}
                      onChange={(e) => setSelectedModel(e.target.value)}
                    >
                      {workspaceData.models.map((m) => (
                        <option
                          key={m.name}
                          value={m.name}
                          disabled={!m.enabled}
                        >
                          {m.name}
                          {!m.enabled ? " — Cần nâng gói" : ""}
                        </option>
                      ))}
                    </Select>
                    <p className="flex items-center gap-1.5 text-xs text-ink-muted">
                      <LockKeyhole
                        className="h-3.5 w-3.5 shrink-0"
                        aria-hidden="true"
                      />
                      <span>
                        Lexora AI Pro dành cho Pro và Ultra; Lexora AI Ultra
                        dành cho Ultra. VinAI chạy offline không qua sổ token
                        online.
                      </span>
                    </p>
                  </div>

                  {/* Live Operation Usage History (1 row per operation, expandable attempts) */}
                  <div className="p-5 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <h2 className="text-sm font-semibold text-ink">
                        {locale === "vi"
                          ? "Lịch sử tiêu dùng AI (Mô phỏng Gateway)"
                          : "AI Usage History"}
                      </h2>
                      <span className="font-mono text-xs text-ink-muted">
                        {usageHistory.length}{" "}
                        {locale === "vi" ? "thao tác" : "ops"}
                      </span>
                    </div>
                    {usageHistory.length === 0 ? (
                      <p className="text-xs text-ink-muted">
                        {locale === "vi"
                          ? "Chưa có lượt gọi AI nào trong kỳ này. Tải PDF để đọc không trừ token."
                          : "No AI operations recorded yet. Uploading PDFs for reading never deducts tokens."}
                      </p>
                    ) : (
                      <div className="overflow-x-auto rounded-xl border border-border">
                        <table className="w-full border-collapse text-left text-xs">
                          <thead>
                            <tr className="border-b border-border bg-surface-muted text-[11px] font-semibold text-ink-muted">
                              <th scope="col" className="px-3 py-2">
                                {locale === "vi" ? t("Thao tác") : "Operation"}
                              </th>
                              <th scope="col" className="px-3 py-2">
                                {locale === "vi" ? "Mô hình" : "Model"}
                              </th>
                              <th scope="col" className="px-3 py-2">
                                {locale === "vi" ? "Trạng thái" : "Status"}
                              </th>
                              <th scope="col" className="px-3 py-2">
                                {locale === "vi"
                                  ? "Trừ gói / Hỗ trợ"
                                  : "Plan / Subsidy"}
                              </th>
                              <th scope="col" className="px-3 py-2">
                                {locale === "vi" ? "Chi tiết" : "Details"}
                              </th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-border">
                            {usageHistory.map((op) => {
                              const isOpen = expandedUsageOpId === op.id;
                              return (
                                <tr key={op.id} className="align-top">
                                  <td className="px-3 py-2">
                                    <p className="font-medium text-ink">
                                      {op.operation_type === "translate"
                                        ? "Dịch thử"
                                        : "Hỏi đáp"}
                                    </p>
                                    <p className="font-mono text-[10px] text-ink-muted">
                                      {op.id}
                                    </p>
                                  </td>
                                  <td className="px-3 py-2 font-mono text-[11px] text-ink-secondary">
                                    {op.model_label || op.model_id}
                                  </td>
                                  <td className="px-3 py-2">
                                    <Badge
                                      tone={
                                        op.status === "settled"
                                          ? "default"
                                          : op.status === "released"
                                            ? "muted"
                                            : "warning"
                                      }
                                    >
                                      {op.status}
                                    </Badge>
                                  </td>
                                  <td className="px-3 py-2 font-mono text-[11px] text-ink">
                                    {op.plan_charged_tokens.toLocaleString(
                                      "vi-VN",
                                    )}
                                    {op.subsidized_tokens > 0
                                      ? ` (+${op.subsidized_tokens.toLocaleString("vi-VN")} hỗ trợ)`
                                      : ""}
                                  </td>
                                  <td className="px-3 py-2">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setExpandedUsageOpId(
                                          isOpen ? null : op.id,
                                        )
                                      }
                                      className="text-[11px] font-medium text-primary hover:underline"
                                    >
                                      {isOpen
                                        ? "Ẩn"
                                        : `${op.attempts.length} attempt`}
                                    </button>
                                    {isOpen ? (
                                      <div className="mt-1 space-y-0.5 font-mono text-[10px] text-ink-muted">
                                        <p>
                                          Kỳ: {op.billing_period} · Key:{" "}
                                          {op.idempotency_key}
                                        </p>
                                        {op.attempts.map((a) => (
                                          <p key={a.id}>
                                            #{a.attempt_number} {a.status} ·
                                            verified{" "}
                                            {a.verified_tokens.toLocaleString(
                                              "vi-VN",
                                            )}
                                          </p>
                                        ))}
                                      </div>
                                    ) : null}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                </div>
              </div>);
}
