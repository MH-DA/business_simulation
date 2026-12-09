import type { CollectedPlace } from "../../types/index.ts";
import { hasBlog, hasInstagram, hasIntro, isUnchecked } from "../checked.ts";

// 챗봇에 넘길 "우리 가게 자료". 비교 9항목(있음/없음)만으로는 가게 맞춤 문구를 쓸 수 없어서,
// 소개글 원문·키워드·리뷰 원문 일부를 함께 넘긴다.
// - 숫자(비율, 개수)는 모두 여기서 코드로 계산한다. LLM은 이 값을 옮겨 쓰기만 한다.
// - 수집하지 못한 항목은 "없음"이 아니라 "확인 전"으로 적는다.
// - 리뷰는 본문만 넘긴다. 작성자 같은 개인정보는 애초에 저장하지 않는다.

export const MAX_REVIEWS = 15;
const REVIEW_CHARS = 160;
const INTRO_CHARS = 400;
const MAX_KEYWORD_STATS = 8;

const clip = (s: string, n: number) => {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n)}…` : t;
};

const list = (items: string[], unchecked: boolean) => (unchecked ? "확인 전" : items.length ? items.join(", ") : "없음");

function byNewest(a: { visitedDate?: string; createdDate?: string }, b: { visitedDate?: string; createdDate?: string }) {
  const da = a.createdDate ?? a.visitedDate ?? "";
  const db = b.createdDate ?? b.visitedDate ?? "";
  return db.localeCompare(da);
}

export function buildStoreFacts(place: CollectedPlace): string {
  const s = place.store;
  const lines: string[] = [`가게 이름: ${s.name} / 업종: ${s.industry} (${s.category})`];

  const intro = hasIntro(s);
  lines.push(`소개글: ${intro === undefined ? "확인 전" : intro ? `"${clip(s.intro!, INTRO_CHARS)}"` : "없음"}`);
  lines.push(`대표 키워드: ${list(s.representativeKeywords, isUnchecked(s, "representativeKeywords"))}`);
  lines.push(`편의시설: ${list(s.amenities, isUnchecked(s, "amenities"))}`);
  if (s.coupons.length) lines.push(`쿠폰 내용: ${s.coupons.join(", ")}`);
  if (s.openHours) lines.push(`영업시간: ${s.openHours}`);
  if (s.closedDays) lines.push(`휴무일: ${s.closedDays}`);
  if (s.ownerPhotoCount !== undefined) lines.push(`사장님이 올린 사진: ${s.ownerPhotoCount}장`);
  const insta = hasInstagram(s);
  const blog = hasBlog(s);
  lines.push(`인스타그램 연결: ${insta === undefined ? "확인 전" : insta ? "있음" : "없음"} / 블로그 연결: ${blog === undefined ? "확인 전" : blog ? "있음" : "없음"}`);

  // "이런 점이 좋았어요" — 분모는 참여 인원. 비율은 코드가 계산한 값만 쓴다.
  const stats = [...place.keywordStats].sort((a, b) => b.count - a.count).slice(0, MAX_KEYWORD_STATS);
  if (stats.length) {
    const who = s.keywordParticipants ? `참여 ${s.keywordParticipants}명 기준` : "참여 인원 확인 전";
    lines.push(`손님이 고른 '이런 점이 좋았어요' (${who}):`);
    for (const k of stats) {
      // 분석 결과 화면(lib/metrics)과 같은 방식: 선택 인원 ÷ 참여 인원
      const pct = s.keywordParticipants ? ` (${Math.round((k.count / s.keywordParticipants) * 100)}%)` : "";
      lines.push(`- ${k.keyword}: ${k.count}명${pct}`);
    }
  } else {
    lines.push("손님이 고른 '이런 점이 좋았어요': 확인 전");
  }

  // 리뷰 원문 (최신순 일부)
  const reviews = [...place.reviews].filter((r) => r.body?.trim()).sort(byNewest);
  if (reviews.length) {
    const shown = reviews.slice(0, MAX_REVIEWS);
    const replied = reviews.filter((r) => r.hasOwnerReply).length;
    lines.push("");
    lines.push(`리뷰 원문 (수집한 리뷰 ${reviews.length}개 중 최신 ${shown.length}개, 사장님 답글 있는 리뷰 ${replied}개):`);
    shown.forEach((r, i) => {
      const date = r.visitedDate ? ` (${r.visitedDate.slice(0, 10)} 방문)` : "";
      const reply = r.hasOwnerReply ? " [답글 있음]" : "";
      lines.push(`${i + 1}. ${clip(r.body, REVIEW_CHARS)}${date}${reply}`);
    });
  } else {
    lines.push("리뷰 원문: 수집 전 (리뷰 내용을 근거로 말하지 않는다)");
  }

  return lines.join("\n");
}
