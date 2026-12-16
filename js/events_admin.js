// Events Admin (Firestore v8) — O365 operator-enabled
// Full replacement version with:
// - Browse Month support
// - Upcoming mode support
// - Location, status, and search filters
// - New Location create-on-demand
// - Banner preview/upload/remove
// - Recurrence create
// - Compact event list with edit, sharing, and registration actions
// - Backward compatibility with existing schema where possible

(function () {
  // ---------- Constants ----------
  const PUBLIC_EVENT_URL_BASE = "https://intranet.livingrealtykw.com/event_public.html?id=";
  const DEFAULT_OWNERS = "training@livingrealtykw.com";
  const STORAGE_BUCKET_URL = "gs://kwlrintranet.firebasestorage.app";
  const MAX_BANNER_SIZE = 10 * 1024 * 1024; // 10MB

  // ---------- DOM ----------
  const containerList = document.getElementById("eventsContainer");
  const locationFilter = document.getElementById("locationFilter");
  const searchInput = document.getElementById("searchInput");
  const statusFilter = document.getElementById("statusFilter");
  const eventCount = document.getElementById("eventCount");
  const btnNew = document.getElementById("btnNew");

  // Browse controls
  const btnModeUpcoming = document.getElementById("btnModeUpcoming");
  const btnModeMonth = document.getElementById("btnModeMonth");
  const btnPrevMonth = document.getElementById("btnPrevMonth");
  const btnNextMonth = document.getElementById("btnNextMonth");
  const btnTodayMonth = document.getElementById("btnTodayMonth");
  const currentMonthLabel = document.getElementById("currentMonthLabel");
  const monthNavWrap = document.getElementById("monthNavWrap");

  // Edit modal
  const editModalEl = document.getElementById("editModal");
  const editModal = editModalEl ? new bootstrap.Modal(editModalEl) : null;
  const editForm = document.getElementById("editForm");
  const editTitle = document.getElementById("editTitle");
  const editErr = document.getElementById("editErr");
  const editErrInline = document.getElementById("editErrInline");
  const editOk = document.getElementById("editOk");
  const editBusy = document.getElementById("editBusy");
  const btnSave = document.getElementById("btnSave");

  // Fields
  const f_title = document.getElementById("f_title");
  const f_status = document.getElementById("f_status");
  const f_branch = document.getElementById("f_branch"); // may be null
  const f_resourceId = document.getElementById("f_resourceId");
  const f_resourceName = document.getElementById("f_resourceName");
  const f_start = document.getElementById("f_start");
  const f_end = document.getElementById("f_end");
  const f_description = document.getElementById("f_description");
  const f_detailDescription = document.getElementById("f_detailDescription");
  const f_detailPreview = document.getElementById("f_detailPreview");
  const f_allowRegistration = document.getElementById("f_allowRegistration");
  const f_capacity = document.getElementById("f_capacity");
  const f_remaining = document.getElementById("f_remaining");
  const f_regOpensDays = document.getElementById("f_regOpensDays");
  const f_regClosesDays = document.getElementById("f_regClosesDays");
  const f_visibility = document.getElementById("f_visibility");
  const f_colorPreset = document.getElementById("f_colorPreset");
  const f_color = document.getElementById("f_color");
  const f_regOpenNow = document.getElementById("f_regOpenNow");

  // New Location fields
  const f_newLocationName = document.getElementById("f_newLocationName");
  const newLocationDetailsWrap = document.getElementById("newLocationDetailsWrap");
  const f_newLocationAddress = document.getElementById("f_newLocationAddress");
  const f_newLocationOwners = document.getElementById("f_newLocationOwners");
  const f_newLocationMapsUrl = document.getElementById("f_newLocationMapsUrl"); // may be null
  const f_newLocationMapsEmbedUrl = document.getElementById("f_newLocationMapsEmbedUrl"); // may be null

  const newLocationMapPreviewWrap = document.getElementById("newLocationMapPreviewWrap");
  const newLocationMapPreview = document.getElementById("newLocationMapPreview");

  // Recurrence
  const f_repeat = document.getElementById("f_repeat");
  const f_interval = document.getElementById("f_interval");
  const weeklyDaysWrap = document.getElementById("weeklyDaysWrap");
  const f_repeatEndType = document.getElementById("f_repeatEndType");
  const repeatCountWrap = document.getElementById("repeatCountWrap");
  const f_repeatCount = document.getElementById("f_repeatCount");
  const repeatUntilWrap = document.getElementById("repeatUntilWrap");
  const f_repeatUntil = document.getElementById("f_repeatUntil");

  // Delete modal
  const delModalEl = document.getElementById("delModal");
  const delModal = delModalEl ? new bootstrap.Modal(delModalEl) : null;
  const delMsg = document.getElementById("delMsg");
  const delErr = document.getElementById("delErr");
  const delBusy = document.getElementById("delBusy");
  const btnDoDelete = document.getElementById("btnDoDelete");

  // Banner elements
  const f_bannerPreview = document.getElementById("f_bannerPreview");
  const f_bannerPlaceholder = document.getElementById("f_bannerPlaceholder");
  const f_bannerFile = document.getElementById("f_bannerFile");
  const bannerProgWrap = document.getElementById("bannerProgWrap");
  const bannerProg = document.getElementById("bannerProg");
  const f_bannerRemove = document.getElementById("f_bannerRemove");
  const f_bannerMeta = document.getElementById("f_bannerMeta");

  // Toast
  const copyToastEl = document.getElementById("copyToast");
  const copyToast = copyToastEl ? new bootstrap.Toast(copyToastEl, { delay: 2000 }) : null;

  // ---------- State ----------
  let resources = [];
  let allEvents = [];
  let eventsReady = false;
  let filtered = [];
  let editingId = null;
  let pendingDeleteId = null;
  let unsubscribeEvents = null;

  let editDetailHTMLOriginal = "";
  let editDetailTouched = false;

  // Browse state
  let currentViewMode = "upcoming"; // upcoming | month
  let currentMonthCursor = new Date();

  // Banner state
  let pendingBannerFile = null;
  let pendingBannerMeta = null;
  let existingBannerPath = null;
  let existingBannerUrl = null;
  let flagRemoveBanner = false;

  // New location derived maps
  let derivedMapsUrl = "";
  let derivedMapsEmbedUrl = "";

  const _bannerUrlCache = new Map();

  // ---------- Storage ----------
  const storage =
    window.storage && typeof window.storage.ref === "function"
      ? window.storage
      : firebase.app().storage(STORAGE_BUCKET_URL);

  // ---------- Utils ----------
  const esc = (s) =>
    String(s ?? "").replace(/[&<>"']/g, (m) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[m]));

  function toDate(ts) {
    if (!ts) return null;
    if (typeof ts.toDate === "function") return ts.toDate();
    const d = new Date(ts);
    return isNaN(d.getTime()) ? null : d;
  }

  const eventDateFormat = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });
  const eventTimeFormat = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });

  function formatEventRange(start, end) {
    const from = `${eventDateFormat.format(start)}, ${eventTimeFormat.format(start)}`;
    if (!end) return from;
    const endTime = eventTimeFormat.format(end);
    const sameDay = start.toDateString() === end.toDateString();
    const to = sameDay ? endTime : `${eventDateFormat.format(end)}, ${endTime}`;
    return `${from} – ${to}`;
  }


  function inputValueFromDate(d) {
    if (!d) return "";
    const pad = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function dtLocalFromInput(value) {
    return value ? new Date(value) : null;
  }

  function showCopyToast() {
    if (copyToast) copyToast.show();
  }

  async function copyToClipboard(text) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.style.position = "fixed";
        ta.style.top = "-1000px";
        ta.style.left = "-1000px";
        document.body.appendChild(ta);
        ta.focus();
        ta.select();
        document.execCommand("copy");
        document.body.removeChild(ta);
      }
      showCopyToast();
    } catch (e) {
      console.warn("Copy failed:", e);
      alert("Copy failed. Please copy manually:\n" + text);
    }
  }

  function publicEventUrl(eventId) {
    return `${PUBLIC_EVENT_URL_BASE}${encodeURIComponent(eventId)}`;
  }

  function getOperator() {
    const msalUser = window.KWLR && window.KWLR.currentUser ? window.KWLR.currentUser : null;
    const fbUser = firebase.auth && firebase.auth().currentUser ? firebase.auth().currentUser : null;

    const email = (msalUser && msalUser.email) || (fbUser && fbUser.email) || null;
    const name = (msalUser && msalUser.name) || (fbUser && (fbUser.displayName || fbUser.email)) || null;
    const oid = (msalUser && (msalUser.oid || msalUser.objectId)) || null;

    return { email, name, oid, source: msalUser ? "msal" : fbUser ? "firebase" : "none" };
  }

  // ---------- Date / Browse helpers ----------
  function startOfToday() {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    return d;
  }

  function getMonthStart(d) {
    return new Date(d.getFullYear(), d.getMonth(), 1, 0, 0, 0, 0);
  }

  function getMonthEndExclusive(d) {
    return new Date(d.getFullYear(), d.getMonth() + 1, 1, 0, 0, 0, 0);
  }

  function formatMonthYear(d) {
    return d.toLocaleDateString(undefined, { month: "long", year: "numeric" });
  }

  function refreshViewModeUI() {
    const isUpcoming = currentViewMode === "upcoming";

    if (btnModeUpcoming) {
      btnModeUpcoming.setAttribute("aria-pressed", String(isUpcoming));
      btnModeUpcoming.classList.toggle("btn-primary", isUpcoming);
      btnModeUpcoming.classList.toggle("btn-outline-primary", !isUpcoming);
    }
    if (btnModeMonth) {
      btnModeMonth.setAttribute("aria-pressed", String(!isUpcoming));
      btnModeMonth.classList.toggle("btn-primary", !isUpcoming);
      btnModeMonth.classList.toggle("btn-outline-primary", isUpcoming);
    }
    if (monthNavWrap) {
      monthNavWrap.classList.toggle("d-none", isUpcoming);
    }
    if (currentMonthLabel) {
      currentMonthLabel.textContent = formatMonthYear(currentMonthCursor);
    }
  }

  // ---------- Registration windows ----------
  function deriveRegWindowDays(startDate, opensDays, closesDays) {
    const openMs = (Number(opensDays) || 0) * 86400000;
    const closeMs = (Number(closesDays) || 0) * 86400000;
    const regOpensAt = new Date(startDate.getTime() - openMs);
    let regClosesAt = new Date(startDate.getTime() - closeMs);
    if (regOpensAt >= regClosesAt) regClosesAt = new Date(regOpensAt.getTime() + 30 * 60000);
    return { regOpensAt, regClosesAt };
  }

  // ---------- Text <-> HTML ----------
  function plainToHtml(text) {
    const escText = esc(text || "");
    const urlRegex = /((?:https?:\/\/|www\.)[^\s<]+)/gi;
    const linked = escText.replace(urlRegex, (m) => {
      const href = m.startsWith("www.") ? `https://${m}` : m;
      return `<a href="${href}" target="_blank" rel="noopener">${m}</a>`;
    });
    return linked.replace(/\n/g, "<br>");
  }

  function htmlToPlainForTextarea(html) {
    if (!html) return "";
    const tmp = document.createElement("div");
    const normalized = String(html)
      .replace(/<\s*br\s*\/?>/gi, "\n")
      .replace(/<\/\s*(p|div|li|h[1-6])\s*>/gi, "\n");
    tmp.innerHTML = normalized;
    const text = tmp.textContent || "";
    return text.replace(/\r\n/g, "\n").replace(/\n{3,}/g, "\n\n");
  }

  function clearEditErrors() {
    [editErr, editErrInline, editOk].forEach((el) => {
      if (!el) return;
      el.classList.add("d-none");
      el.textContent = "";
    });
  }

  function showInlineError(msg) {
    if (!editErrInline) return;
    editErrInline.textContent = msg;
    editErrInline.classList.remove("d-none");
  }

  // ---------- Colors ----------
  function normalizeHex(hex) {
    let v = String(hex || "").trim();
    if (!v) return "#3b82f6";
    if (!v.startsWith("#")) v = `#${v}`;
    if (/^#[0-9a-fA-F]{3}$/.test(v)) {
      v = "#" + v.slice(1).split("").map((c) => c + c).join("");
    }
    if (!/^#[0-9a-fA-F]{6}$/.test(v)) return "#3b82f6";
    return v.toLowerCase();
  }

  function isPreset(hex) {
    const presets = ["#3b82f6", "#22c55e", "#ef4444", "#eab308", "#a855f7", "#f97316", "#14b8a6", "#64748b"];
    return presets.includes(normalizeHex(hex));
  }

  // ---------- New Location ----------
  function buildMapsUrlsFromAddress(address) {
    const a = (address || "").trim();
    if (!a) return { mapsUrl: "", mapsEmbedUrl: "" };
    const q = encodeURIComponent(a);
    return {
      mapsUrl: `https://www.google.com/maps?q=${q}`,
      mapsEmbedUrl: `https://www.google.com/maps?q=${q}&output=embed`,
    };
  }

  function updateNewLocationMapPreview(address) {
    const { mapsUrl, mapsEmbedUrl } = buildMapsUrlsFromAddress(address);
    derivedMapsUrl = mapsUrl;
    derivedMapsEmbedUrl = mapsEmbedUrl;

    if (f_newLocationMapsUrl) f_newLocationMapsUrl.value = mapsUrl;
    if (f_newLocationMapsEmbedUrl) f_newLocationMapsEmbedUrl.value = mapsEmbedUrl;

    if (newLocationMapPreviewWrap && newLocationMapPreview) {
      if (mapsEmbedUrl) {
        newLocationMapPreview.src = mapsEmbedUrl;
        newLocationMapPreviewWrap.classList.remove("d-none");
      } else {
        newLocationMapPreview.src = "";
        newLocationMapPreviewWrap.classList.add("d-none");
      }
    }
  }

  function debounce(fn, ms = 250) {
    let t = null;
    return function (...args) {
      clearTimeout(t);
      t = setTimeout(() => fn.apply(this, args), ms);
    };
  }

  const debouncedMapUpdate = debounce(() => {
    updateNewLocationMapPreview(f_newLocationAddress ? f_newLocationAddress.value : "");
  }, 250);

  function toggleNewLocationDetails() {
    if (!newLocationDetailsWrap || !f_newLocationName) return;
    const typed = (f_newLocationName.value || "").trim();
    if (typed) {
      newLocationDetailsWrap.classList.remove("d-none");
      if (f_newLocationAddress) updateNewLocationMapPreview(f_newLocationAddress.value);
    } else {
      newLocationDetailsWrap.classList.add("d-none");
      if (newLocationMapPreviewWrap) newLocationMapPreviewWrap.classList.add("d-none");
      if (newLocationMapPreview) newLocationMapPreview.src = "";
      derivedMapsUrl = "";
      derivedMapsEmbedUrl = "";
    }
  }

  if (f_newLocationName && newLocationDetailsWrap) {
    f_newLocationName.addEventListener("input", toggleNewLocationDetails);
    toggleNewLocationDetails();
  }

  if (f_newLocationAddress) {
    f_newLocationAddress.addEventListener("input", () => debouncedMapUpdate());
  }

  async function ensureResourceSelectedOrCreateNew() {
    const typed = ((f_newLocationName && f_newLocationName.value) || "").trim();

    if (typed) {
      const q = await window.db.collection("resources").where("name", "==", typed).limit(1).get();
      if (!q.empty) {
        const doc = q.docs[0];
        if (f_resourceId) f_resourceId.value = doc.id;
        if (f_resourceName) f_resourceName.value = typed;
        return { resourceId: doc.id, resourceName: typed, created: false };
      }

      const operator = getOperator();
      const address = ((f_newLocationAddress && f_newLocationAddress.value) || "").trim();
      const auto = buildMapsUrlsFromAddress(address);
      const mapsUrl = auto.mapsUrl || derivedMapsUrl || "";
      const mapsEmbedUrl = auto.mapsEmbedUrl || derivedMapsEmbedUrl || "";

      const payload = {
        name: typed,
        address,
        mapsUrl,
        mapsEmbedUrl,
        owners: (((f_newLocationOwners && f_newLocationOwners.value) || DEFAULT_OWNERS)).trim(),
        capacity: f_capacity && f_capacity.value !== "" && !isNaN(Number(f_capacity.value)) ? Number(f_capacity.value) : null,
        requiresApproval: false,
        type: "room",
        branch: "",
        createdAt: firebase.firestore.FieldValue.serverTimestamp(),
        createdByEmail: operator.email || null,
        createdByName: operator.name || null,
        createdByOid: operator.oid || null,
      };

      const ref = await window.db.collection("resources").add(payload);
      await loadResources();

      if (f_resourceId) f_resourceId.value = ref.id;
      if (f_resourceName) f_resourceName.value = typed;

      return { resourceId: ref.id, resourceName: typed, created: true };
    }

    const resourceId = (f_resourceId && f_resourceId.value) || "";
    const resourceName = ((f_resourceName && f_resourceName.value) || "").trim();
    return { resourceId, resourceName, created: false };
  }

  // ---------- Banner ----------
  function resetBannerStateAndUI() {
    pendingBannerFile = null;
    pendingBannerMeta = null;
    existingBannerPath = null;
    existingBannerUrl = null;
    flagRemoveBanner = false;

    if (f_bannerFile) f_bannerFile.value = "";
    if (f_bannerMeta) f_bannerMeta.textContent = "";
    if (f_bannerPreview) {
      f_bannerPreview.src = "";
      f_bannerPreview.style.display = "none";
    }
    if (f_bannerPlaceholder) f_bannerPlaceholder.style.display = "";
    if (f_bannerRemove) f_bannerRemove.classList.add("d-none");
    if (bannerProgWrap) bannerProgWrap.classList.add("d-none");
    if (bannerProg) bannerProg.style.width = "0%";
  }

  function loadBannerFromEvent(ev) {
    existingBannerPath = ev.bannerPath || null;
    existingBannerUrl = ev.bannerUrl || null;
    flagRemoveBanner = false;
    pendingBannerFile = null;
    pendingBannerMeta = null;

    if (f_bannerFile) f_bannerFile.value = "";
    if (f_bannerMeta) {
      const metaParts = [];
      if (ev.bannerWidth && ev.bannerHeight) metaParts.push(`${ev.bannerWidth}×${ev.bannerHeight}`);
      if (ev.bannerType) metaParts.push(ev.bannerType);
      if (ev.bannerSize) metaParts.push(`${Math.round(ev.bannerSize / 1024)} KB`);
      f_bannerMeta.textContent = metaParts.join(" · ");
    }

    if (existingBannerUrl && f_bannerPreview) {
      f_bannerPreview.src = existingBannerUrl;
      f_bannerPreview.style.display = "";
      if (f_bannerPlaceholder) f_bannerPlaceholder.style.display = "none";
      if (f_bannerRemove) f_bannerRemove.classList.remove("d-none");
    } else {
      if (f_bannerPreview) {
        f_bannerPreview.src = "";
        f_bannerPreview.style.display = "none";
      }
      if (f_bannerPlaceholder) f_bannerPlaceholder.style.display = "";
      if (f_bannerRemove) f_bannerRemove.classList.add("d-none");
    }
  }

  function validateBannerFile(file) {
    if (!file) return null;
    const okTypes = ["image/jpeg", "image/png"];
    if (!okTypes.includes(file.type)) return "Only JPEG or PNG is allowed.";
    if (file.size > MAX_BANNER_SIZE) return "File exceeds 10 MB.";
    return null;
  }

  function getImageMeta(file) {
    return new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => {
        const img = new Image();
        img.onload = () => {
          resolve({
            width: img.naturalWidth,
            height: img.naturalHeight,
            type: file.type,
            size: file.size,
            dataUrl: fr.result,
          });
        };
        img.onerror = reject;
        img.src = fr.result;
      };
      fr.onerror = reject;
      fr.readAsDataURL(file);
    });
  }

  async function previewBannerFile(file) {
    const meta = await getImageMeta(file);
    pendingBannerMeta = meta;
    if (f_bannerPreview) {
      f_bannerPreview.src = meta.dataUrl;
      f_bannerPreview.style.display = "";
    }
    if (f_bannerPlaceholder) f_bannerPlaceholder.style.display = "none";
    if (f_bannerRemove) f_bannerRemove.classList.remove("d-none");
    if (f_bannerMeta) {
      f_bannerMeta.textContent = `${meta.width}×${meta.height} · ${file.type} · ${Math.round(file.size / 1024)} KB`;
    }
  }

  async function uploadBannerToStorage(file, eventIdOrGroupId) {
    if (!file) return null;
    const safeName = (file.name || "banner").replace(/[^\w.\-]+/g, "_");
    const path = `events/${eventIdOrGroupId}/${Date.now()}_${safeName}`;
    const ref = storage.ref().child(path);

    try {
      if (bannerProgWrap) bannerProgWrap.classList.remove("d-none");
      if (bannerProg) bannerProg.style.width = "0%";

      const res = await new Promise((resolve, reject) => {
        const task = ref.put(file);
        task.on(
          "state_changed",
          (snap) => {
            const pct = snap.totalBytes ? (snap.bytesTransferred / snap.totalBytes) * 100 : 0;
            if (bannerProg) bannerProg.style.width = `${pct.toFixed(0)}%`;
          },
          (err) => reject(err),
          async () => {
            try {
              const url = await ref.getDownloadURL();
              resolve({ url, path });
            } catch (e) {
              reject(e);
            }
          }
        );
      });

      if (bannerProg) bannerProg.style.width = "100%";
      return res;
    } catch (err) {
      if (bannerProgWrap) bannerProgWrap.classList.add("d-none");
      const msg =
        err && err.code === "storage/unauthorized"
          ? "Upload not authorized by Storage Rules."
          : String(err).toLowerCase().includes("cors") || String(err).toLowerCase().includes("preflight")
          ? "Upload blocked by CORS. Ensure CORS allows your domain."
          : err && err.message
          ? err.message
          : "Upload failed.";
      showInlineError(msg);
      throw err;
    } finally {
      setTimeout(() => bannerProgWrap && bannerProgWrap.classList.add("d-none"), 400);
    }
  }

  async function deleteBannerAtPath(path) {
    if (!path) return;
    try {
      const ref = storage.ref().child(path);
      await ref.delete();
    } catch (err) {
      console.warn("delete banner failed:", err);
    }
  }

  function resolveBannerUrl(evt, { thumbnail = false } = {}) {
    try {
      if (thumbnail && evt.bannerThumbUrl) return Promise.resolve(evt.bannerThumbUrl);

      const direct = evt.bannerUrl || (evt.banner && evt.banner.url);
      if (direct && typeof direct === "string") return Promise.resolve(direct);

      const path = evt.bannerPath || (evt.banner && evt.banner.path);
      if (path && typeof path === "string") {
        if (_bannerUrlCache.has(path)) return Promise.resolve(_bannerUrlCache.get(path));
        return storage
          .ref(path)
          .getDownloadURL()
          .then((url) => {
            _bannerUrlCache.set(path, url);
            return url;
          })
          .catch(() => evt.bannerThumbUrl || null);
      }
    } catch (e) {
      console.warn("resolveBannerUrl error:", e);
    }
    return Promise.resolve(evt.bannerThumbUrl || null);
  }

  if (f_bannerFile) {
    f_bannerFile.addEventListener("change", async () => {
      clearEditErrors();
      const file = f_bannerFile.files && f_bannerFile.files[0];
      const err = validateBannerFile(file);
      if (err) {
        pendingBannerFile = null;
        pendingBannerMeta = null;
        if (f_bannerMeta) f_bannerMeta.textContent = err;
        if (f_bannerPreview) {
          f_bannerPreview.src = "";
          f_bannerPreview.style.display = "none";
        }
        if (f_bannerPlaceholder) f_bannerPlaceholder.style.display = "";
        if (f_bannerRemove) f_bannerRemove.classList.add("d-none");
        return;
      }
      pendingBannerFile = file;
      flagRemoveBanner = false;
      await previewBannerFile(file);
    });
  }

  if (f_bannerRemove) {
    f_bannerRemove.addEventListener("click", () => {
      flagRemoveBanner = true;
      pendingBannerFile = null;
      pendingBannerMeta = null;
      if (f_bannerFile) f_bannerFile.value = "";
      if (f_bannerMeta) f_bannerMeta.textContent = existingBannerUrl ? "Marked for removal on save." : "";
      if (f_bannerPreview) {
        f_bannerPreview.src = "";
        f_bannerPreview.style.display = "none";
      }
      if (f_bannerPlaceholder) f_bannerPlaceholder.style.display = "";
      f_bannerRemove.classList.add("d-none");
    });
  }

  // ---------- Recurrence UI ----------
  function updateRepeatUI() {
    const repeat = (f_repeat && f_repeat.value) || "none";
    const endType = (f_repeatEndType && f_repeatEndType.value) || "count";

    if (weeklyDaysWrap) weeklyDaysWrap.style.display = repeat === "weekly" ? "" : "none";
    if (repeatCountWrap) repeatCountWrap.style.display = endType === "count" ? "" : "none";
    if (repeatUntilWrap) repeatUntilWrap.style.display = endType === "until" ? "" : "none";
  }

  if (f_repeat) f_repeat.addEventListener("change", updateRepeatUI);
  if (f_repeatEndType) f_repeatEndType.addEventListener("change", updateRepeatUI);

  if (f_colorPreset && f_color) {
    f_colorPreset.addEventListener("change", () => {
      if (f_colorPreset.value === "__custom") return;
      f_color.value = normalizeHex(f_colorPreset.value);
    });
    f_color.addEventListener("input", () => {
      const v = normalizeHex(f_color.value);
      f_colorPreset.value = isPreset(v) ? v : "__custom";
    });
  }

  if (f_detailDescription && f_detailPreview) {
    f_detailDescription.addEventListener("input", () => {
      editDetailTouched = true;
      f_detailPreview.innerHTML = plainToHtml(f_detailDescription.value || "");
    });
  }

  if (f_resourceId && f_resourceName) {
    f_resourceId.addEventListener("change", () => {
      const hit = resources.find((r) => r.id === f_resourceId.value);
      f_resourceName.value = hit ? (hit.name || "") : "";
    });
  }

  // ---------- Filters ----------
  function populateLocationFilter(resourcesList) {
    if (!locationFilter) return;
    const opts = [`<option value="ALL">All Locations</option>`];
    const byName = [...resourcesList].sort((a, b) => String(a.name || "").localeCompare(String(b.name || "")));
    byName.forEach((r) => {
      const nm = r.name || r.id || "Location";
      opts.push(`<option value="RS:${esc(r.id)}">${esc(nm)}</option>`);
    });
    locationFilter.innerHTML = opts.join("");
  }

  function applyFilter() {
    refreshViewModeUI();
    if (!eventsReady) return;

    const q = (searchInput?.value || "").toLowerCase().trim();
    const locSel = locationFilter?.value || "ALL";
    const status = statusFilter?.value || "ALL";

    const today = startOfToday();
    const monthStart = getMonthStart(currentMonthCursor);
    const monthEndExclusive = getMonthEndExclusive(currentMonthCursor);

    filtered = allEvents.filter((ev) => {
      const evStart = toDate(ev.start);
      if (!evStart || (status !== "ALL" && ev.status !== status)) return false;

      // view mode filter
      if (currentViewMode === "upcoming") {
        if (evStart < today) return false;
      } else if (currentViewMode === "month") {
        if (evStart < monthStart || evStart >= monthEndExclusive) return false;
      }

      // location filter
      if (locSel !== "ALL") {
        if (!locSel.startsWith("RS:")) return false;
        const rid = locSel.slice(3);
        if ((ev.resourceId || "") !== rid) return false;
      }

      // keyword filter
      if (q) {
        const hay = [
          ev.title,
          ev.description,
          ev.detailDescription,
          ev.resourceName,
          ev.status,
          ev.visibility,
        ]
          .map((v) => (v || "").toString().toLowerCase());

        if (!hay.some((v) => v.includes(q))) return false;
      }

      return true;
    });

    renderList();
  }

  // ---------- Render ----------
  function drawEventQr(canvas) {
    const qr = qrcode(0, "M");
    qr.addData(publicEventUrl(canvas.dataset.id));
    qr.make();
    const cells = qr.getModuleCount();
    const scale = 20;
    // Keep four white modules on every side for scanners.
    canvas.width = canvas.height = (cells + 8) * scale;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = "black";
    for (let row = 0; row < cells; row++) {
      for (let col = 0; col < cells; col++) {
        if (qr.isDark(row, col)) ctx.fillRect((col + 4) * scale, (row + 4) * scale, scale, scale);
      }
    }
  }

  const qrObserver = new IntersectionObserver((entries, observer) => {
    for (const { target, isIntersecting } of entries) {
      if (!isIntersecting || !target.isConnected) continue;
      observer.unobserve(target);
      drawEventQr(target);
    }
  }, { rootMargin: "200px" });

  function renderList() {
    qrObserver.disconnect();
    containerList.querySelectorAll("[data-bs-toggle='dropdown']").forEach((button) => {
      bootstrap.Dropdown.getInstance(button)?.dispose();
    });
    eventCount.textContent = filtered.length === 1 ? "1 event" : `${filtered.length} events`;
    if (!filtered.length) {
      containerList.innerHTML = `
        <div class="text-center text-muted py-5">
          <i class="bi bi-calendar-x me-2"></i>No events match your filters.
        </div>`;
      return;
    }
    const groups = {};
    for (const e of filtered) {
      const d = toDate(e.start);
      if (!d) continue;
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
      (groups[key] ||= { label: d.toLocaleString(undefined, { month: "long", year: "numeric" }), events: [] }).events.push(
        e
      );
    }
    const parts = [`<div class="event-columns event-list-header" aria-hidden="true">
      <span>Event</span><span>Date &amp; time</span><span>Location</span><span>Status</span><span class="text-center">QR code</span><span>Actions</span>
    </div>`];
    for (const group of Object.values(groups)) {
      parts.push(`<h4 class="month-header">${esc(group.label)}</h4>`);
      for (const event of group.events) parts.push(renderEventRow(event));
    }
    containerList.innerHTML = parts.join("");
    containerList.querySelectorAll("[data-bs-toggle='dropdown']").forEach((button) => {
      bootstrap.Dropdown.getOrCreateInstance(button, {
        popperConfig: (config) => ({ ...config, strategy: "fixed" }),
      });
    });

    // wire actions
    containerList.querySelectorAll(".event-qr").forEach((button) => {
      const canvas = button.querySelector("canvas");
      qrObserver.observe(canvas);
      button.addEventListener("click", () => {
        if (!canvas.width) drawEventQr(canvas);
        const link = document.createElement("a");
        link.download = `event-${canvas.dataset.id}-qr.png`;
        link.href = canvas.toDataURL("image/png");
        link.click();
      });
    });
    containerList.querySelectorAll("[data-action='edit']").forEach((btn) => {
      btn.addEventListener("click", () => openEdit(btn.getAttribute("data-id")));
    });
    containerList.querySelectorAll("[data-action='delete']").forEach((btn) => {
      btn.addEventListener("click", () => openDelete(btn.getAttribute("data-id")));
    });
    containerList.querySelectorAll("[data-action='copy-link']").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.getAttribute("data-id");
        if (!id) return;
        copyToClipboard(publicEventUrl(id));
      });
    });

    const eventsById = new Map(filtered.map((event) => [event._id, event]));
    containerList.querySelectorAll(".event-thumbnail").forEach(async (thumbnail) => {
      const event = eventsById.get(thumbnail.dataset.id);
      const url = await resolveBannerUrl(event, { thumbnail: true });
      if (!url || !thumbnail.isConnected) return;

      const img = new Image();
      img.alt = "";
      img.loading = "lazy";
      img.addEventListener("error", () => img.remove(), { once: true });
      img.addEventListener("load", () => thumbnail.replaceChildren(img), { once: true });
      img.src = url;
      thumbnail.append(img);
    });

    containerList.querySelectorAll(".event-details").forEach((details) => {
      details.addEventListener("toggle", async () => {
        if (!details.open || details.dataset.bannerLoaded) return;
        details.dataset.bannerLoaded = "true";
        const url = await resolveBannerUrl(eventsById.get(details.dataset.id));
        if (!url || !details.isConnected) return;
        const img = new Image();
        img.className = "event-banner rounded mt-2";
        img.alt = "Event banner";
        img.src = url;
        details.append(img);
      });
    });
  }

  function renderEventRow(e) {
    const id = esc(e._id);
    const title = esc(e.title || "Untitled Event");
    const dateLine = formatEventRange(toDate(e.start), toDate(e.end));
    const location = e.resourceName;
    const remaining = typeof e.remaining === "number" ? e.remaining : null;
    const capacity = typeof e.capacity === "number" ? e.capacity : null;
    const availability = capacity == null ? remaining : `${remaining}/${capacity}`;
    const color = e.color ? normalizeHex(e.color) : null;
    const status = e.status || "Unknown";
    const statusClass = status === "published" ? "text-bg-success" : "text-bg-light border";

    return `
      <article class="event-card">
        <div class="event-columns">
          <div class="event-identity">
            <div class="event-thumbnail" data-id="${id}" aria-hidden="true"><i class="bi bi-image"></i></div>
            <div class="event-title">
              ${color ? `<span class="event-color" style="background-color:${esc(color)}" aria-hidden="true"></span>` : ""}
              ${title}
            </div>
          </div>
          <div class="event-meta">${esc(dateLine)}</div>
          <div class="event-meta">${esc(location || "No location")}</div>
          <div>
            <span class="badge text-capitalize ${statusClass}">${esc(status)}</span>
            ${e.visibility ? `<div class="event-meta text-capitalize">${esc(e.visibility)}</div>` : ""}
            ${remaining == null ? "" : `<div class="event-meta">${availability} left</div>`}
          </div>
          <button type="button" class="event-qr btn btn-link" aria-label="Download QR code for ${title}">
            <canvas width="0" height="0" data-id="${id}" aria-hidden="true"></canvas>
            Download
          </button>
          <div class="event-actions">
            <button type="button" class="btn btn-outline-secondary btn-sm" data-action="edit" data-id="${id}" aria-label="Edit ${title}">Edit</button>
            <div data-registrations></div>
            <div class="dropdown">
              <button type="button" class="btn btn-outline-secondary btn-sm dropdown-toggle" data-bs-toggle="dropdown" aria-expanded="false" aria-label="More actions for ${title}">⋯</button>
              <ul class="dropdown-menu dropdown-menu-end">
                <li><a class="dropdown-item" href="${esc(publicEventUrl(e._id))}" target="_blank" rel="noopener">Open public page</a></li>
                <li><button type="button" class="dropdown-item" data-action="copy-link" data-id="${id}">Copy public link</button></li>
                <li><hr class="dropdown-divider"></li>
                <li><button type="button" class="dropdown-item text-danger" data-action="delete" data-id="${id}">Delete event</button></li>
              </ul>
            </div>
          </div>
        </div>
        <details class="event-details" data-id="${id}">
          <summary>Details<span class="visually-hidden"> for ${title}</span></summary>
          <div class="event-description mt-2">${esc(e.description || "No description")}</div>
        </details>
      </article>`;
  }

  // ---------- Load ----------
  async function loadResources() {
    const col = window.db.collection("resources");
    let snap;

    try {
      snap = await col.orderBy("name", "asc").get();
      resources = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    } catch (err) {
      console.warn("resources orderBy(name) failed; client-sort fallback:", err);
      snap = await col.get();
      resources = snap.docs
        .map((d) => ({ id: d.id, ...d.data() }))
        .sort((a, b) => String(a.name || "").localeCompare(String(b.name || "")));
    }

    if (f_resourceId) {
      const opts = [`<option value="">-- select --</option>`].concat(
        resources
          .filter((r) => (r.name || "").trim())
          .map((r) => `<option value="${esc(r.id)}">${esc(r.name)}</option>`)
      );
      f_resourceId.innerHTML = opts.join("");
    }

    populateLocationFilter(resources);
  }

  function attachEventsListener() {
    if (typeof unsubscribeEvents === "function") {
      unsubscribeEvents();
      unsubscribeEvents = null;
    }

    const col = window.db.collection("events");

    try {
      unsubscribeEvents = col
        .orderBy("start", "asc")
        .onSnapshot(
          (snap) => {
            allEvents = snap.docs.map((d) => ({ _id: d.id, ...d.data() }));
            eventsReady = true;
            applyFilter();
          },
          (err) => {
            eventsReady = false;
            eventCount.textContent = "";
            console.error("events listener error:", err);
            if (containerList) {
              containerList.innerHTML = `<div class="text-danger py-4 text-center">Failed to load events.</div>`;
            }
          }
        );
    } catch (err) {
      console.error("events listener threw:", err);
      if (containerList) {
        containerList.innerHTML = `<div class="text-danger py-4 text-center">Failed to load events.</div>`;
      }
    }
  }

  // ---------- Edit ----------
  function backfillRegDays(ev) {
    const startDate = toDate(ev.start);
    const opensAt = toDate(ev.regOpensAt);
    const closesAt = toDate(ev.regClosesAt);

    function daysBefore(start, other) {
      if (!start || !other) return null;
      const ms = start.getTime() - other.getTime();
      if (ms <= 0) return 0;
      return Math.round(ms / 86400000);
    }

    let opensDays = daysBefore(startDate, opensAt);
    let closesDays = daysBefore(startDate, closesAt);

    if (opensDays == null) opensDays = 7;
    if (closesDays == null) closesDays = 1;

    if (f_regOpensDays) f_regOpensDays.value = String(opensDays);
    if (f_regClosesDays) f_regClosesDays.value = String(closesDays);
    if (f_regOpenNow) f_regOpenNow.checked = opensAt ? opensAt <= new Date() : false;
  }

  function openEdit(id) {
    clearEditErrors();
    if (editOk) editOk.classList.add("d-none");
    if (btnSave) btnSave.disabled = false;
    if (editBusy) editBusy.classList.add("d-none");

    editingId = id || null;
    if (editTitle) editTitle.textContent = editingId ? "Edit Event" : "New Event";

    const oldShare = editModalEl?.querySelector("#editShareBox");
    if (oldShare && oldShare.parentElement) oldShare.parentElement.removeChild(oldShare);

    // defaults
    if (f_title) f_title.value = "";
    if (f_status) f_status.value = "draft";
    if (f_branch) f_branch.value = "";
    if (f_resourceId) f_resourceId.value = "";
    if (f_resourceName) f_resourceName.value = "";
    if (f_start) f_start.value = "";
    if (f_end) f_end.value = "";
    if (f_description) f_description.value = "";
    if (f_detailDescription) f_detailDescription.value = "";
    if (f_detailPreview) f_detailPreview.innerHTML = "";
    editDetailHTMLOriginal = "";
    editDetailTouched = false;

    if (f_allowRegistration) f_allowRegistration.value = "true";
    if (f_capacity) f_capacity.value = "";
    if (f_remaining) f_remaining.value = "";
    if (f_regOpensDays) f_regOpensDays.value = "7";
    if (f_regClosesDays) f_regClosesDays.value = "1";
    if (f_regOpenNow) f_regOpenNow.checked = false;

    if (f_visibility) f_visibility.value = "public";
    if (f_colorPreset) f_colorPreset.value = "#3b82f6";
    if (f_color) f_color.value = "#3b82f6";

    derivedMapsUrl = "";
    derivedMapsEmbedUrl = "";
    if (f_newLocationName) f_newLocationName.value = "";
    if (f_newLocationAddress) f_newLocationAddress.value = "";
    if (f_newLocationOwners) f_newLocationOwners.value = DEFAULT_OWNERS;
    if (f_newLocationMapsUrl) f_newLocationMapsUrl.value = "";
    if (f_newLocationMapsEmbedUrl) f_newLocationMapsEmbedUrl.value = "";

    if (newLocationMapPreviewWrap) newLocationMapPreviewWrap.classList.add("d-none");
    if (newLocationMapPreview) newLocationMapPreview.src = "";

    toggleNewLocationDetails();

    if (f_repeat) f_repeat.value = "none";
    if (f_interval) f_interval.value = "1";
    if (f_repeatEndType) f_repeatEndType.value = "count";
    if (f_repeatCount) f_repeatCount.value = "1";
    if (f_repeatUntil) f_repeatUntil.value = "";
    updateRepeatUI();

    resetBannerStateAndUI();

    if (!editingId) {
      if (editModal) editModal.show();
      return;
    }

    const ev = allEvents.find((x) => x._id === editingId);
    if (!ev) {
      showInlineError("Event not found.");
      return;
    }

    if (f_title) f_title.value = ev.title || "";
    if (f_status) f_status.value = ev.status || "draft";
    if (f_branch) f_branch.value = ev.branch || "";
    if (f_resourceId) f_resourceId.value = ev.resourceId || "";
    if (f_resourceName) f_resourceName.value = ev.resourceName || "";
    if (f_start) f_start.value = inputValueFromDate(toDate(ev.start));
    if (f_end) f_end.value = inputValueFromDate(toDate(ev.end));
    if (f_description) f_description.value = ev.description || "";

    editDetailHTMLOriginal = ev.detailDescription || "";
    editDetailTouched = false;
    if (f_detailDescription) f_detailDescription.value = htmlToPlainForTextarea(editDetailHTMLOriginal);
    if (f_detailPreview) f_detailPreview.innerHTML = editDetailHTMLOriginal;

    if (f_allowRegistration) f_allowRegistration.value = ev.allowRegistration === false ? "false" : "true";
    if (f_capacity) f_capacity.value = ev.capacity ?? "";
    if (f_remaining) f_remaining.value = ev.remaining ?? "";
    if (f_visibility) f_visibility.value = ev.visibility || "public";

    if (ev.color) {
      if (f_colorPreset) f_colorPreset.value = isPreset(ev.color) ? normalizeHex(ev.color) : "__custom";
      if (f_color) f_color.value = normalizeHex(ev.color);
    }

    backfillRegDays(ev);
    loadBannerFromEvent(ev);

    try {
      const modalBody = editModalEl.querySelector(".modal-body");
      if (modalBody) {
        const box = document.createElement("div");
        box.id = "editShareBox";
        box.className = "alert alert-light border d-flex align-items-center justify-content-between flex-wrap";
        const url = publicEventUrl(editingId);
        box.innerHTML = `
          <div class="me-2 mb-2 mb-sm-0">
            <div class="fw-semibold">Event Detail Page</div>
            <a href="${esc(url)}" target="_blank" rel="noopener" class="link-primary text-decoration-underline">
              ${esc(url)}
            </a>
          </div>
          <div class="d-flex align-items-center gap-1">
            <button type="button"
                    class="btn btn-light btn-sm p-1"
                    id="btnEditCopyLink"
                    data-bs-toggle="tooltip" data-bs-title="Copy public link" aria-label="Copy link">
              <i class="bi bi-clipboard"></i>
            </button>
          </div>
        `;
        modalBody.prepend(box);

        const btnEditCopyLink = box.querySelector("#btnEditCopyLink");
        if (btnEditCopyLink) btnEditCopyLink.addEventListener("click", () => copyToClipboard(url));
        box.querySelectorAll("[data-bs-toggle='tooltip']").forEach((el) => new bootstrap.Tooltip(el));
      }
    } catch (e) {
      console.warn("Failed to inject share box:", e);
    }

    if (editModal) editModal.show();
  }

  // ---------- Recurrence ----------
  function getSelectedWeekdays() {
    const boxes = weeklyDaysWrap ? weeklyDaysWrap.querySelectorAll("input[type='checkbox']") : [];
    return Array.from(boxes)
      .filter((x) => x.checked)
      .map((x) => Number(x.value))
      .filter((n) => !isNaN(n));
  }

  function buildOccurrences({ repeat, interval, start, end, endType, count, until, weekdays }) {
    if (!repeat || repeat === "none") {
      return [{ start, end }];
    }

    const out = [];
    const durationMs = end.getTime() - start.getTime();
    const limitCount = endType === "count" ? Math.max(1, Number(count) || 1) : 9999;
    const limitUntil = endType === "until" && until ? new Date(until.getFullYear(), until.getMonth(), until.getDate(), 23, 59, 59, 999) : null;

    function pushOcc(occStart) {
      out.push({ start: new Date(occStart), end: new Date(occStart.getTime() + durationMs) });
    }

    let made = 0;
    let cursor = new Date(start);

    if (repeat === "daily") {
      while (made < limitCount) {
        if (!limitUntil || cursor <= limitUntil) pushOcc(cursor);
        else break;
        made++;
        cursor = new Date(cursor.getTime() + interval * 86400000);
      }
    } else if (repeat === "weekly") {
      const startDow = start.getDay();
      let weekStart = new Date(start);
      weekStart.setDate(start.getDate() - startDow);
      weekStart.setHours(0, 0, 0, 0);

      while (made < limitCount) {
        for (const dow of (weekdays && weekdays.length ? weekdays : [startDow])) {
          const occStart = new Date(weekStart);
          occStart.setDate(weekStart.getDate() + dow);
          occStart.setHours(start.getHours(), start.getMinutes(), 0, 0);

          if (occStart < start) continue;
          if (limitUntil && occStart > limitUntil) {
            made = limitCount;
            break;
          }

          pushOcc(occStart);
          made++;
          if (made >= limitCount) break;
        }
        weekStart = new Date(weekStart.getTime() + interval * 7 * 86400000);
      }
    } else if (repeat === "monthly") {
      const startDay = start.getDate();
      while (made < limitCount) {
        if (!limitUntil || cursor <= limitUntil) pushOcc(cursor);
        else break;
        made++;
        const m = cursor.getMonth();
        const y = cursor.getFullYear();
        const next = new Date(y, m + interval, startDay, start.getHours(), start.getMinutes(), 0, 0);
        cursor = next;
      }
    }

    return out;
  }

  // ---------- Conflict ----------
  async function hasConflict(resourceId, start, end, ignoreId) {
    if (!resourceId || !start || !end) return null;
    const col = window.db.collection("events");
    try {
      const snap = await col
        .where("resourceId", "==", resourceId)
        .where("start", "<", end)
        .orderBy("start", "asc")
        .limit(80)
        .get();

      const overlap = snap.docs
        .map((d) => ({ id: d.id, _id: d.id, ...d.data() }))
        .filter((ev) => ev.id !== ignoreId && ev._id !== ignoreId)
        .some((ev) => {
          const s = toDate(ev.start);
          const e = toDate(ev.end);
          if (!s || !e) return false;
          return s < end && e > start;
        });

      return overlap ? "Time conflict: this location is already occupied in that time range." : null;
    } catch (err) {
      console.warn("conflict check failed; allowing save:", err);
      return null;
    }
  }

  // ---------- Delete ----------
  function openDelete(id) {
    pendingDeleteId = id || null;
    if (!pendingDeleteId) return;

    const ev = allEvents.find((x) => x._id === pendingDeleteId);
    if (delMsg) {
      delMsg.textContent = ev ? `Are you sure to delete "${ev.title || "this event"}"?` : "Are you sure to delete this event?";
    }
    if (delErr) {
      delErr.textContent = "";
      delErr.classList.add("d-none");
    }
    if (delBusy) delBusy.classList.add("d-none");
    if (btnDoDelete) btnDoDelete.disabled = false;
    if (delModal) delModal.show();
  }

  if (btnDoDelete) {
    btnDoDelete.addEventListener("click", async () => {
      if (!pendingDeleteId) return;

      if (btnDoDelete) btnDoDelete.disabled = true;
      if (delBusy) delBusy.classList.remove("d-none");
      if (delErr) {
        delErr.textContent = "";
        delErr.classList.add("d-none");
      }

      try {
        const ev = allEvents.find((x) => x._id === pendingDeleteId);
        await window.db.collection("events").doc(pendingDeleteId).delete();

        if (ev && ev.bannerPath) {
          try {
            await deleteBannerAtPath(ev.bannerPath);
          } catch (_) {}
        }

        if (delModal) delModal.hide();
      } catch (err) {
        console.error("Delete failed:", err);
        if (delErr) {
          delErr.textContent = err && err.message ? err.message : "Delete failed.";
          delErr.classList.remove("d-none");
        }
      } finally {
        if (btnDoDelete) btnDoDelete.disabled = false;
        if (delBusy) delBusy.classList.add("d-none");
      }
    });
  }

  // ---------- New ----------
  if (btnNew) btnNew.addEventListener("click", () => openEdit(null));

  // ---------- Save ----------
  if (editForm) {
    editForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      clearEditErrors();
      if (btnSave) btnSave.disabled = true;
      if (editBusy) editBusy.classList.remove("d-none");

      try {
        const title = ((f_title && f_title.value) || "").trim();
        const status = ((f_status && f_status.value) || "draft").trim();
        const start = dtLocalFromInput(f_start && f_start.value);
        const end = dtLocalFromInput(f_end && f_end.value);
        const description = ((f_description && f_description.value) || "").trim();
        const detailDescriptionText = (f_detailDescription && f_detailDescription.value) || "";
        const detailDescriptionHtml = editDetailTouched ? plainToHtml(detailDescriptionText) : (editDetailHTMLOriginal || plainToHtml(detailDescriptionText));
        const allowRegistration = ((f_allowRegistration && f_allowRegistration.value) || "true") === "true";
        const visibility = ((f_visibility && f_visibility.value) || "public").trim();
        const color = normalizeHex((f_color && f_color.value) || (f_colorPreset && f_colorPreset.value) || "#3b82f6");

        const capacity = f_capacity && f_capacity.value !== "" && !isNaN(Number(f_capacity.value)) ? Number(f_capacity.value) : null;
        const remaining = f_remaining && f_remaining.value !== "" && !isNaN(Number(f_remaining.value)) ? Number(f_remaining.value) : null;

        let opensDays = f_regOpensDays && f_regOpensDays.value !== "" ? Number(f_regOpensDays.value) : 7;
        let closesDays = f_regClosesDays && f_regClosesDays.value !== "" ? Number(f_regClosesDays.value) : 1;

        if (f_regOpenNow && f_regOpenNow.checked && start) {
          const diffMs = start.getTime() - Date.now();
          opensDays = Math.max(0, Math.floor(diffMs / 86400000));
          if (f_regOpensDays) f_regOpensDays.value = String(opensDays);
        }

        const repeat = (f_repeat && f_repeat.value) || "none";
        const interval = Math.max(1, Number((f_interval && f_interval.value) || 1));
        const endType = (f_repeatEndType && f_repeatEndType.value) || "count";
        const count = Math.max(1, Number((f_repeatCount && f_repeatCount.value) || 1));
        const until = f_repeatUntil && f_repeatUntil.value ? new Date(`${f_repeatUntil.value}T00:00:00`) : null;
        const weekdays = getSelectedWeekdays();

        if (!title) throw new Error("Title is required.");
        if (!start || !end) throw new Error("Start and End are required.");
        if (end <= start) throw new Error("End must be later than Start.");

        const { resourceId, resourceName } = await ensureResourceSelectedOrCreateNew();
        if (!resourceId || !resourceName) throw new Error("Please select a Location or enter a new Location.");

        const operator = getOperator();

        // ----- UPDATE -----
        if (editingId) {
          const conflictMsg = await hasConflict(resourceId, start, end, editingId);
          if (conflictMsg) throw new Error(conflictMsg);

          let bannerPayload = {};

          if (pendingBannerFile) {
            const up = await uploadBannerToStorage(pendingBannerFile, editingId);
            bannerPayload = {
              bannerUrl: up.url,
              bannerPath: up.path,
              bannerWidth: (pendingBannerMeta && pendingBannerMeta.width) || null,
              bannerHeight: (pendingBannerMeta && pendingBannerMeta.height) || null,
              bannerType: (pendingBannerMeta && pendingBannerMeta.type) || (pendingBannerFile && pendingBannerFile.type) || null,
              bannerSize: (pendingBannerMeta && pendingBannerMeta.size) || (pendingBannerFile && pendingBannerFile.size) || null,
            };
            if (existingBannerPath && existingBannerPath !== up.path) {
              await deleteBannerAtPath(existingBannerPath);
            }
          } else if (flagRemoveBanner && existingBannerPath) {
            await deleteBannerAtPath(existingBannerPath);
            bannerPayload = {
              bannerUrl: firebase.firestore.FieldValue.delete(),
              bannerPath: firebase.firestore.FieldValue.delete(),
              bannerWidth: firebase.firestore.FieldValue.delete(),
              bannerHeight: firebase.firestore.FieldValue.delete(),
              bannerType: firebase.firestore.FieldValue.delete(),
              bannerSize: firebase.firestore.FieldValue.delete(),
            };
          }

          const payload = {
            title,
            description,
            detailDescription: detailDescriptionHtml,
            branch: firebase.firestore.FieldValue.delete(),
            resourceId,
            resourceName,
            color,
            visibility,
            status,
            start,
            end,
            allowRegistration,
            capacity: capacity != null ? capacity : firebase.firestore.FieldValue.delete(),
            remaining: remaining != null ? remaining : firebase.firestore.FieldValue.delete(),
            updatedAt: new Date(),
            updatedByEmail: operator.email || null,
            updatedByName: operator.name || null,
            updatedByOid: operator.oid || null,
            ...bannerPayload,
          };

          if (allowRegistration) {
            const { regOpensAt, regClosesAt } = deriveRegWindowDays(start, opensDays, closesDays);
            payload.regOpensAt = regOpensAt;
            payload.regClosesAt = regClosesAt;
          } else {
            payload.regOpensAt = firebase.firestore.FieldValue.delete();
            payload.regClosesAt = firebase.firestore.FieldValue.delete();
          }

          await window.db.collection("events").doc(editingId).update(payload);

          if (editOk) {
            editOk.textContent = "Saved.";
            editOk.classList.remove("d-none");
          }
          setTimeout(() => editModal && editModal.hide(), 800);
          return;
        }

        // ----- CREATE -----
        const occurrences = buildOccurrences({ repeat, interval, start, end, endType, count, until, weekdays });
        if (!occurrences.length) throw new Error("No occurrences generated. Check your repeat settings.");

        let newBannerData = null;
        if (pendingBannerFile) {
          const groupId = window.db.collection("_").doc().id;
          const up = await uploadBannerToStorage(pendingBannerFile, groupId);
          newBannerData = {
            bannerUrl: up.url,
            bannerPath: up.path,
            bannerWidth: (pendingBannerMeta && pendingBannerMeta.width) || null,
            bannerHeight: (pendingBannerMeta && pendingBannerMeta.height) || null,
            bannerType: (pendingBannerMeta && pendingBannerMeta.type) || (pendingBannerFile && pendingBannerFile.type) || null,
            bannerSize: (pendingBannerMeta && pendingBannerMeta.size) || (pendingBannerFile && pendingBannerFile.size) || null,
          };
        }

        const batch = window.db.batch();
        const evCol = window.db.collection("events");

        let made = 0;
        let skipped = 0;
        let firstConflictMsg = null;

        for (const occ of occurrences) {
          const occStart = occ.start;
          const occEnd = occ.end;

          const conflictMsg = await hasConflict(resourceId, occStart, occEnd, null);
          if (conflictMsg) {
            skipped++;
            if (!firstConflictMsg) firstConflictMsg = conflictMsg;
            continue;
          }

          const docRef = evCol.doc();

          const payload = {
            title,
            description,
            detailDescription: detailDescriptionHtml,
            resourceId,
            resourceName,
            color,
            visibility,
            status,
            start: occStart,
            end: occEnd,
            allowRegistration,
            createdAt: new Date(),
            createdByEmail: operator.email || null,
            createdByName: operator.name || null,
            createdByOid: operator.oid || null,
            updatedAt: new Date(),
            updatedByEmail: operator.email || null,
            updatedByName: operator.name || null,
            updatedByOid: operator.oid || null,
            ...(capacity != null ? { capacity } : {}),
            ...(remaining != null ? { remaining } : capacity != null ? { remaining: capacity } : {}),
            ...(newBannerData || {}),
          };

          if (allowRegistration) {
            const { regOpensAt, regClosesAt } = deriveRegWindowDays(occStart, opensDays, closesDays);
            payload.regOpensAt = regOpensAt;
            payload.regClosesAt = regClosesAt;
          }

          batch.set(docRef, payload);
          made++;
        }

        if (made === 0) {
          if (firstConflictMsg) {
            showInlineError(`All occurrences conflict with existing events. ${firstConflictMsg}`);
            return;
          }
          throw new Error("No events were created.");
        }

        await batch.commit();

        if (editOk) {
          editOk.textContent = skipped > 0 ? `Created ${made} occurrence(s). Skipped ${skipped} due to conflict.` : `Created ${made} occurrence(s).`;
          editOk.classList.remove("d-none");
        }

        setTimeout(() => editModal && editModal.hide(), 900);
      } catch (err) {
        console.error("Save failed:", err);
        showInlineError(err && err.message ? err.message : "Save failed.");
      } finally {
        if (btnSave) btnSave.disabled = false;
        if (editBusy) editBusy.classList.add("d-none");
      }
    });
  }

  // ---------- Top filter events ----------
  locationFilter?.addEventListener("change", applyFilter);
  statusFilter?.addEventListener("change", applyFilter);
  searchInput?.addEventListener("input", () => {
    clearTimeout(searchInput._t);
    searchInput._t = setTimeout(applyFilter, 120);
  });

  // ---------- Browse controls ----------
  btnModeUpcoming?.addEventListener("click", () => {
    currentViewMode = "upcoming";
    applyFilter();
  });

  btnModeMonth?.addEventListener("click", () => {
    currentViewMode = "month";
    applyFilter();
  });

  btnPrevMonth?.addEventListener("click", () => {
    currentMonthCursor = new Date(currentMonthCursor.getFullYear(), currentMonthCursor.getMonth() - 1, 1);
    currentViewMode = "month";
    applyFilter();
  });

  btnNextMonth?.addEventListener("click", () => {
    currentMonthCursor = new Date(currentMonthCursor.getFullYear(), currentMonthCursor.getMonth() + 1, 1);
    currentViewMode = "month";
    applyFilter();
  });

  btnTodayMonth?.addEventListener("click", () => {
    currentMonthCursor = new Date();
    currentViewMode = "month";
    applyFilter();
  });

  // ---------- Init ----------
  document.addEventListener("DOMContentLoaded", async () => {
    if (!window.db) {
      if (containerList) containerList.innerHTML = `<div class="text-danger py-4 text-center">Firestore not initialized.</div>`;
      return;
    }

    refreshViewModeUI();
    updateRepeatUI();

    await loadResources();
    attachEventsListener();
  });
})();
