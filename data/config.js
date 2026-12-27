/*!
 * config.js — 요양메이트 공개 런타임 설정 (비밀값 0개)
 * · 브랜드명은 BRAND_NAME / BRAND_NAME_EN 에서 관리합니다 (명칭 교체 시 이 값과 정적 HTML을 함께 수정).
 * · 현재는 "로컬 모드($0 · 서버 미연결)"로 동작합니다. SUPABASE_URL 이 비어 있으면
 *   어떤 네트워크 요청도 보내지 않고, 리드는 브라우저 localStorage(cm_leads)에만 저장됩니다.
 * · 연결 시에는 공개 publishable(anon) 키만 사용하고, service_role 키는 절대 넣지 않습니다.
 *   (테이블 RLS: anon INSERT 만 허용 · SELECT/UPDATE/DELETE 차단)
 */
window.YOYANGMATE_CONFIG = {
  BRAND_NAME: "요양메이트",
  BRAND_NAME_EN: "YoyangMate",
  SUPABASE_URL: "",
  SUPABASE_ANON_KEY: "",
  TABLE_LEADS: "care_leads",
  TABLE_AGENCIES: "care_agencies",
  MODE: "local",

  /* 수동 연결(컨시어지) 외부 연락처 슬롯 — 지금은 비워 둠(화면 미노출 · 추후 확장용) */
  CONCIERGE_CHANNEL_URL: "",
  CONCIERGE_LABEL: ""
};
