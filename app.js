// 모든 페이지가 같이 쓰는 함수 모음

// ---------- Supabase 연결 ----------
// 브라우저에 넣어도 되는 값만 둔다 (Project URL, Publishable key).
// Secret key / service_role key는 절대 여기에 넣지 않는다.
const SUPABASE_URL = "https://fikbsakmilpevbgpozhq.supabase.co";
const SUPABASE_KEY = "sb_publishable_VNnEr57WucxnYGCIW6odwQ_F0PlrtQt";
const db = supabase.createClient(SUPABASE_URL, SUPABASE_KEY);

const IMAGE_BUCKET = "card-images";

// 카드 색: CSS 클래스 이름 → 화면에 보이는 이름
const CARD_COLORS = {
  butter: "노랑", peach: "살구", mint: "민트",
  sky: "하늘", lilac: "라벤더", paper: "흰색",
};

// 태그를 만든다. 글자는 textContent로 넣어서 HTML로 해석되지 않게 한다.
function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function toast(message) {
  let box = document.querySelector(".toast");
  if (!box) box = document.body.appendChild(el("div", "toast"));
  box.textContent = message;
  box.classList.add("show");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => box.classList.remove("show"), 2600);
}

// ---------- 오류를 한국어로 ----------

const NETWORK_MESSAGE = "서버에 연결하지 못했습니다. 인터넷 연결을 확인하고 다시 해 주세요.";

// [영어 오류에 들어 있는 말, 화면에 보여 줄 한국어]
const ERROR_KO = [
  [/Invalid login credentials/i, "이메일 또는 비밀번호가 맞지 않습니다."],
  [/User already registered/i, "이미 가입된 이메일입니다. 로그인 탭에서 들어오세요."],
  [/Email not confirmed/i, "이메일 인증이 끝나지 않았습니다. 가입 메일의 링크를 눌러 주세요."],
  [/Password should be at least/i, "비밀번호를 6자 이상으로 정해 주세요."],
  [/Unable to validate email|is invalid|invalid format/i, "이메일 주소를 확인해 주세요."],
  [/card_rate_limit/i, "이 보드에 카드가 너무 빠르게 붙고 있습니다. 잠시 뒤 다시 해 주세요."],
  [/card_board_full/i, "이 보드는 카드가 가득 찼습니다(1000장)."],
  [/rate limit|too many/i, "요청이 너무 많습니다. 잠시 뒤 다시 해 주세요."],
  [/maximum allowed size|too large/i, "사진이 너무 큽니다. 1MB 이하로 올려 주세요."],
  [/mime type/i, "JPEG 사진만 올릴 수 있습니다."],
  [/row-level security|permission denied/i, "권한이 없습니다."],
  [/violates foreign key/i, "보드를 찾을 수 없습니다."],
  [/violates check constraint/i, "입력한 내용의 길이나 값이 맞지 않습니다."],
  [/Failed to fetch|NetworkError|Load failed|network/i, NETWORK_MESSAGE],
];

// Supabase가 돌려준 오류를 화면에 그대로 보여 줄 한국어 Error로 바꾼다
function friendlyError(err) {
  const text = (err && (err.message || err.error_description || err.error)) || String(err);
  const found = ERROR_KO.find(([pattern]) => pattern.test(text));
  return new Error(found ? found[1] : text);
}

// Supabase 요청을 기다려서 data를 돌려준다.
// 응답의 error든, 네트워크가 끊겨 요청 자체가 실패한 것이든 한국어 Error로 던진다
async function call(request) {
  let result;
  try {
    result = await request;
  } catch (err) {
    throw friendlyError(err);
  }
  if (result.error) throw friendlyError(result.error);
  return result.data;
}

// ---------- 계정 ----------

// 이 함수들은 실패하면 화면에 그대로 보여 줄 한국어 메시지로 Error를 던진다
async function signUp(email, password) {
  email = email.trim().toLowerCase();
  if (password.length < 6) throw new Error("비밀번호를 6자 이상으로 정해 주세요.");
  const data = await call(db.auth.signUp({
    email, password,
    options: { emailRedirectTo: new URL("dashboard.html", location.href).href },
  }));
  // 이메일 인증이 켜져 있으면 세션 없이 돌아온다
  if (!data.session) throw new Error("가입 메일을 보냈습니다. 메일의 링크를 누른 뒤 로그인해 주세요.");
  return { id: data.user.id, email: data.user.email };
}

async function signIn(email, password) {
  email = email.trim().toLowerCase();
  const data = await call(db.auth.signInWithPassword({ email, password }));
  return { id: data.user.id, email: data.user.email };
}

async function signOut() {
  await db.auth.signOut();
}

// 로그인한 사람 { id, email } 또는 null. async라서 await 해야 한다
async function currentUser() {
  const { data } = await db.auth.getSession();
  const user = data.session?.user;
  return user ? { id: user.id, email: user.email } : null;
}

// ---------- 보드 ----------

// 내 보드, 최신순. 보드마다 card_count(카드 수)를 붙인다
async function listMyBoards(userId) {
  const rows = await call(db.from("boards")
    .select("*, cards(count)")
    .eq("owner", userId)
    .order("created_at", { ascending: false }));
  return rows.map(b => ({ ...b, card_count: b.cards?.[0]?.count ?? 0 }));
}

async function createBoard({ title, description }) {
  const user = await currentUser();
  if (!user) throw new Error("로그인이 필요합니다");
  return call(db.from("boards")
    .insert({ owner: user.id, title, description: description || null })
    .select()
    .single());
}

// 없는 보드는 null
async function getBoard(id) {
  if (!/^[0-9a-f-]{36}$/.test(id)) return null;
  return call(db.from("boards").select("*").eq("id", id).maybeSingle());
}

// ---------- 카드 ----------

// ponytail: 최근 300장만 돌려준다. 더 필요하면 "더 보기" 페이지 나누기를 붙인다
async function listCards(boardId) {
  return call(db.from("cards")
    .select("*")
    .eq("board_id", boardId)
    .order("created_at", { ascending: false })
    .limit(300));
}

// 사진(JPEG Blob)을 보드 폴더에 올리고 누구나 볼 수 있는 주소를 돌려준다
async function uploadImage(boardId, blob) {
  const path = boardId + "/" + crypto.randomUUID() + ".jpg";
  await call(db.storage.from(IMAGE_BUCKET).upload(path, blob, { contentType: "image/jpeg" }));
  return db.storage.from(IMAGE_BUCKET).getPublicUrl(path).data.publicUrl;
}

async function addCard({ board_id, author_name, content, color, image }) {
  return call(db.from("cards")
    .insert({ board_id, author_name, content, color, image: image || null })
    .select()
    .single());
}

// 보드 주인만 지울 수 있다. 권한이 없으면 지워진 줄이 0개로 돌아온다
async function deleteCard(card) {
  const rows = await call(db.from("cards").delete().eq("id", card.id).select());
  if (!rows.length) throw new Error("보드 주인만 지울 수 있습니다");
  // 사진 파일도 정리한다 (실패해도 카드는 이미 지워졌으므로 무시)
  const marker = "/" + IMAGE_BUCKET + "/";
  if (card.image && card.image.includes(marker)) {
    const path = decodeURIComponent(card.image.split(marker)[1].split("?")[0]);
    try { await db.storage.from(IMAGE_BUCKET).remove([path]); } catch {}
  }
}

function boardLink(id) {
  return new URL("board.html?id=" + id, location.href).href;
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast("링크를 복사했습니다");
  } catch {
    prompt("아래 링크를 복사하세요", text);
  }
}

function timeAgo(iso) {
  const sec = Math.round((new Date(iso) - Date.now()) / 1000);
  const rtf = new Intl.RelativeTimeFormat("ko", { numeric: "auto" });
  for (const [unit, size] of [["day", 86400], ["hour", 3600], ["minute", 60]]) {
    if (Math.abs(sec) >= size) return rtf.format(Math.round(sec / size), unit);
  }
  return "방금";
}
