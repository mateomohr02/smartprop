import type { BillingNoticeDto, TenantStatus } from "@smartprop/shared";
import { NOTICE_FALLBACK, NOTICE_TEXT } from "../messages";
import { formatDayShort } from "./format";

export interface NoticeView {
  severity: "warning" | "error";
  text: string;
}

/** Texto de un aviso de la API (`buildBillingNotices`): el codigo manda, la fecha limite sale de la API. */
export function noticeView(notice: BillingNoticeDto): NoticeView {
  return {
    severity: notice.severity,
    text: NOTICE_TEXT[notice.code](formatDayShort(notice.deadline)),
  };
}

/** Aviso por estado cuando no hay datos de la API (agente, o la API no respondio): sin fecha limite. */
export function fallbackNotice(status: TenantStatus): NoticeView | null {
  const text = NOTICE_FALLBACK[status];
  if (text === undefined) return null;
  return { severity: status === "past_due" ? "warning" : "error", text };
}

/** Los avisos que se muestran: los de la API, o el aviso por estado si no hay. Nunca inventa una fecha. */
export function resolveNotices(
  notices: readonly BillingNoticeDto[] | null,
  status: TenantStatus,
): NoticeView[] {
  if (notices !== null && notices.length > 0) return notices.map(noticeView);
  const fallback = fallbackNotice(status);
  return fallback === null ? [] : [fallback];
}
