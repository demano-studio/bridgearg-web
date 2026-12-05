(() => {
  const SUPABASE_URL = "https://wzofuvxsvomntglezygh.supabase.co";
  const SUPABASE_ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Ind6b2Z1dnhzdm9tbnRnbGV6eWdoIiwicm9sZSI6ImFub24iLCJpYXQiOjE3Njk2NTA5ODEsImV4cCI6MjA4NTIyNjk4MX0.tk15_O5FOXzomBLJA08ldvdzN5yk99kK29Vvpvsuvb8";
  const MIAMI_REQUEST_URL = SUPABASE_URL + "/functions/v1/miami-request";
  const SITE_ORIGIN = "https://www.bridgearg.net";
  const OBJECT_PUBLIC = "/storage/v1/object/public/";
  const RENDER_PUBLIC = "/storage/v1/render/image/public/";

  // Sticky header border once scrolled
  const top = document.getElementById("top");
  const onScroll = () => top.classList.toggle("is-scrolled", window.scrollY > 8);
  onScroll();
  window.addEventListener("scroll", onScroll, { passive: true });

  // Scroll reveal
  const io =
    "IntersectionObserver" in window &&
    new IntersectionObserver(
      (entries) => {
        entries.forEach((e) => {
          if (e.isIntersecting) {
            e.target.classList.add("in");
            io.unobserve(e.target);
          }
        });
      },
      { rootMargin: "0px 0px -8% 0px", threshold: 0.08 },
    );
  document.querySelectorAll(".reveal").forEach((el) => (io ? io.observe(el) : el.classList.add("in")));

  // ---------- Selection carousel ----------
  // Same catalog criteria as home getWorks: deleted_at IS NULL, all statuses (available/reserved/sold).
  function shuffleInPlace(arr) {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = arr[i];
      arr[i] = arr[j];
      arr[j] = tmp;
    }
    return arr;
  }

  function escapeHtml(s) {
    return String(s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function transformImageUrl(url, width) {
    if (!url || typeof url !== "string") return "";
    if (!url.includes(OBJECT_PUBLIC) && !url.includes(RENDER_PUBLIC)) return url;
    const base = url.includes(OBJECT_PUBLIC)
      ? url.replace(OBJECT_PUBLIC, RENDER_PUBLIC)
      : url.split("?")[0];
    const joiner = base.includes("?") ? "&" : "?";
    return `${base}${joiner}width=${width}&quality=75&resize=contain`;
  }

  function pad2(n) {
    return String(n).padStart(2, "0");
  }

  function artistNameFromRow(row) {
    const a = row && row.artists;
    const name = a && typeof a.name === "string" ? a.name.trim() : "";
    return name || "Unknown artist";
  }

  async function fetchCatalogWorks() {
    const select =
      "id,title,image_url,status,artists(name,slug)";
    const url =
      SUPABASE_URL +
      "/rest/v1/artworks?select=" +
      encodeURIComponent(select) +
      "&deleted_at=is.null&order=id.asc";
    const res = await fetch(url, {
      headers: {
        apikey: SUPABASE_ANON_KEY,
        Authorization: "Bearer " + SUPABASE_ANON_KEY,
        Accept: "application/json",
      },
    });
    if (!res.ok) throw new Error("Could not load works");
    const rows = await res.json();
    if (!Array.isArray(rows)) return [];
    return rows
      .filter((r) => r && r.id && r.image_url)
      .map((r) => ({
        id: r.id,
        title: (r.title && String(r.title).trim()) || "Untitled",
        artistName: artistNameFromRow(r),
        imageUrl: String(r.image_url),
        status: r.status || "available",
      }));
  }

  function renderSelectionCards(works) {
    const strip = document.getElementById("selectionStrip");
    if (!strip) return;
    const html = works
      .map((w, index) => {
        const href = SITE_ORIGIN + "/artworks/" + w.id;
        const src = transformImageUrl(w.imageUrl, 1200);
        const srcSet = [640, 960, 1200, 1600]
          .map((wpx) => `${transformImageUrl(w.imageUrl, wpx)} ${wpx}w`)
          .join(", ");
        const alt = escapeHtml(`${w.title} – ${w.artistName}`);
        const loading = index < 4 ? "eager" : "lazy";
        return (
          `<figure class="sel-figure" role="listitem" data-work-index="${index}">` +
          `<a class="sel-media" href="${href}" aria-label="${escapeHtml(w.title + " by " + w.artistName)}">` +
          `<img class="sel-img" src="${escapeHtml(src)}" srcset="${escapeHtml(srcSet)}" sizes="(max-width: 560px) 70vw, 440px" alt="${alt}" loading="${loading}" decoding="async">` +
          `</a>` +
          `<figcaption class="sel-meta">` +
          `<a class="sel-artist" href="${href}">${escapeHtml(w.artistName)}</a>` +
          `<a class="sel-title" href="${href}">${escapeHtml(w.title)}</a>` +
          `<a class="sel-view" href="${href}">View work</a>` +
          `</figcaption>` +
          `</figure>`
        );
      })
      .join("");
    strip.innerHTML = html;
    strip.setAttribute("aria-busy", "false");
  }

  function wireSelectionCarousel() {
    const strip = document.getElementById("selectionStrip");
    const thumb = document.getElementById("selThumb");
    const rangeEl = document.getElementById("selRange");
    const countEl = document.getElementById("selCount");
    const prev = document.getElementById("selPrev");
    const next = document.getElementById("selNext");
    if (!strip) return;

    let raf = null;
    const updateProgress = () => {
      raf = null;
      const figures = strip.querySelectorAll("[data-work-index]");
      const total = figures.length;
      if (countEl) countEl.textContent = total ? `${total} works` : "0 works";
      if (!total) return;

      const maxScroll = Math.max(0, strip.scrollWidth - strip.clientWidth);
      const p = maxScroll > 0 ? Math.min(1, Math.max(0, strip.scrollLeft / maxScroll)) : 0;
      if (thumb) thumb.style.transform = `scaleX(${Math.max(0.06, p)})`;

      const itemW = figures[0].getBoundingClientRect().width || 1;
      const visibles = Math.max(1, Math.min(total, Math.round(strip.clientWidth / itemW)));
      const start = Math.min(total, Math.round(p * Math.max(0, total - visibles)) + 1);
      const end = Math.min(total, start + visibles - 1);
      if (rangeEl) rangeEl.textContent = `${pad2(start)} — ${pad2(end)}`;
    };

    const schedule = () => {
      if (raf != null) return;
      raf = requestAnimationFrame(updateProgress);
    };

    strip.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);

    const scrollByWorks = (dir) => {
      const fig = strip.querySelector("[data-work-index]");
      const step = fig ? fig.getBoundingClientRect().width * 2 : strip.clientWidth * 0.6;
      strip.scrollBy({ left: dir * step, behavior: "smooth" });
    };
    if (prev) prev.addEventListener("click", () => scrollByWorks(-1));
    if (next) next.addEventListener("click", () => scrollByWorks(1));

    schedule();
  }

  async function initSelectionCarousel() {
    const strip = document.getElementById("selectionStrip");
    if (!strip) return;
    try {
      const works = await fetchCatalogWorks();
      shuffleInPlace(works);
      if (works.length === 0) throw new Error("empty");
      renderSelectionCards(works);
    } catch (_e) {
      strip.setAttribute("aria-busy", "false");
      strip.innerHTML =
        `<p style="padding:24px var(--sel-fig-pad);margin:0;opacity:.7">Could not load the selection. ` +
        `<a href="${SITE_ORIGIN}/artworks">Browse the collection →</a></p>`;
    }
    wireSelectionCarousel();
  }

  initSelectionCarousel();

  const form = document.getElementById("coffeeForm");
  const wrap = document.getElementById("formWrap");
  const btn = document.getElementById("submitBtn");

  form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    wrap.classList.remove("is-error");
    if (!form.checkValidity()) {
      form.querySelectorAll(":invalid").forEach((el) => el.dispatchEvent(new Event("blur")));
      form.reportValidity();
      return;
    }

    const honeypot = form.querySelector('[name="email_address_check"]');
    if (honeypot && honeypot.value) return; // bot

    const time = form.querySelector('input[name="_time"]:checked');
    const place = form.querySelector('input[name="_place"]:checked');
    const consentEl = form.querySelector('input[name="OPT_IN"]');

    const payload = {
      nombre: document.getElementById("f-nombre").value.trim(),
      apellidos: document.getElementById("f-apellidos").value.trim(),
      email: document.getElementById("f-email").value.trim(),
      whatsapp: document.getElementById("f-wa").value.trim(),
      studio: document.getElementById("f-studio").value.trim(),
      cargo: document.getElementById("f-cargo").value.trim(),
      rubro: document.getElementById("f-rubro").value.trim(),
      web: document.getElementById("f-web").value.trim(),
      // Days removed from UI; empty for backend compatibility (renders as "Any").
      dias: [],
      horario: time ? time.value : "",
      lugar: place ? place.value : "",
      nota: document.getElementById("f-note").value.trim(),
      consent: Boolean(consentEl && consentEl.checked),
      website_hp: honeypot ? honeypot.value : "",
    };

    btn.disabled = true;
    try {
      const res = await fetch(MIAMI_REQUEST_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          apikey: SUPABASE_ANON_KEY,
          Authorization: "Bearer " + SUPABASE_ANON_KEY,
        },
        body: JSON.stringify(payload),
      });
      let body = null;
      try {
        body = await res.json();
      } catch (_e) {
        /* ignore */
      }
      if (!res.ok || (body && body.error)) {
        throw new Error((body && body.error) || "Request failed");
      }
      window.location.href = SITE_ORIGIN + "/contact/success";
    } catch (err) {
      wrap.classList.add("is-error");
      btn.disabled = false;
    }
  });
})();
