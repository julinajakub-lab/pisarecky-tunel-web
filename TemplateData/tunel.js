"use strict";

function startTunel(loaderUrl, config) {
  const params = new URLSearchParams(location.search);
  const canvas = document.querySelector("#unity-canvas");
  const cover = document.querySelector("#cover");
  const message = document.querySelector("#message");
  const progress = document.querySelector("#progress");
  const play = document.querySelector("#play");
  const reload = document.querySelector("#reload");
  const diagnostics = document.querySelector("#diagnostics");
  const messages = {
    noWebGL2: "Tvůj prohlížeč neumí WebGL 2. Zkus aktuální Safari nebo Chrome.",
    load: "Hru se nepodařilo načíst. Zkontroluj připojení a obnov stránku.",
    crash: "Něco se pokazilo. Obnov stránku.",
    memory: "Telefonu došla paměť. Zavři jiné panely a obnov stránku.",
  };
  const state = window.tunel = { progress: [0], ready: false, playing: false, quality: null };
  let instance;
  let failed = false;

  function send(method, value = "") {
    if (instance) instance.SendMessage("WebBridge", method, value);
  }

  state.send = send;

  function showError(reason, detail) {
    if (failed) return;
    failed = true;
    if (detail) console.error("TUNEL_WEB_ERROR", String(detail));
    try { send("OnPageHidden"); } catch (error) { console.warn("TUNEL_SAVE", error); }
    cover.hidden = false;
    message.hidden = false;
    message.textContent = messages[reason];
    document.querySelector("#loading").hidden = true;
    play.hidden = true;
    reload.hidden = false;
  }

  function handleError(detail) {
    const text = String(detail?.message ?? detail ?? "");
    showError(/\b(out of memory|memory access out of bounds|cannot enlarge memory)\b/i.test(text)
      ? "memory" : instance ? "crash" : "load", text);
  }

  function updateProgress(value) {
    const percent = Math.max(progress.value, Math.min(100, Math.floor(100 * value)));
    if (percent === progress.value) return;
    progress.value = percent;
    document.querySelector("#percentage").value = percent + " %";
    state.progress.push(percent);
  }

  function resumeAudio() {
    const context = state.audio?.();
    if (context?.state === "suspended" || context?.state === "interrupted") {
      context.resume().catch(() => {
        // Activation can expire in the background. The next click or touch can retry.
      });
    }
  }

  function begin() {
    if (!instance || !state.ready || failed) return;
    resumeAudio();
    state.playing = true;
    send("OnPlay");
    cover.hidden = true;
    canvas.focus({ preventScroll: true });
  }

  function updateReady() {
    if (!instance || !state.ready || failed) return;
    updateProgress(1);
    document.querySelector("#loading").hidden = true;
    message.hidden = true;
    play.hidden = false;
    if (state.playing || (params.has("autotest") && params.get("audio") !== "1")) begin();
  }

  state.onReady = () => {
    state.ready = true;
    state.readyAt = performance.now();
    updateReady();
  };
  state.resumeAudio = resumeAudio;
  play.addEventListener("click", begin);
  reload.addEventListener("click", () => location.reload());
  document.addEventListener("touchend", resumeAudio, { passive: true });
  document.addEventListener("click", resumeAudio);
  canvas.addEventListener("touchcancel", () => send("OnTouchCancel"), { passive: true });
  canvas.addEventListener("webglcontextlost", event => {
    event.preventDefault();
    showError("crash");
  });

  for (const event of ["gesturestart", "gesturechange", "gestureend", "touchmove", "dblclick", "contextmenu"]) {
    document.addEventListener(event, e => e.preventDefault(), { passive: false });
  }
  window.visualViewport?.addEventListener("resize", () => {
    document.documentElement.style.height = window.visualViewport.height + "px";
    document.body.style.height = window.visualViewport.height + "px";
  });

  const probe = document.createElement("canvas").getContext("webgl2");
  if (!probe) {
    showError("noWebGL2");
    return;
  }
  state.renderer = probe.getParameter(
    probe.getExtension("WEBGL_debug_renderer_info")?.UNMASKED_RENDERER_WEBGL ?? probe.RENDERER
  );
  probe.getExtension("WEBGL_lose_context")?.loseContext();

  const cap = ["1", "2", "3"].includes(params.get("dpr")) ? Number(params.get("dpr")) : 2;
  config.devicePixelRatio = Math.min(window.devicePixelRatio, cap);
  config.cacheControl = url => /\/Build\/[a-f0-9]{32}\./i.test(new URL(url, location.href).pathname)
    ? "immutable" : "no-store";
  config.errorHandler = error => {
    handleError(error);
    return true;
  };
  config.showBanner = (text, type) => {
    if (type === "error") handleError(text);
    else console.warn("Unity:", text);
  };

  const script = document.createElement("script");
  script.src = loaderUrl;
  script.onerror = () => showError("load", loaderUrl);
  script.onload = () => {
    createUnityInstance(canvas, config, updateProgress).then(unity => {
      instance = window.unityInstance = unity;
      updateReady();
    }).catch(handleError);
  };
  document.body.append(script);

  if (params.get("fps") === "1") {
    diagnostics.hidden = false;
    const buildId = document.querySelector("#build-id").textContent;
    let frames = 0;
    let sample = performance.now();
    const update = now => {
      frames++;
      if (now - sample >= 1000) {
        const fps = state.fps ?? frames * 1000 / (now - sample);
        const heap = state.heapBytes?.();
        const scale = state.quality?.scale?.toFixed(2) ?? "–";
        diagnostics.value = Math.round(fps) + " fps · " + (state.quality?.tier ?? "–") + " · ×" + scale
          + "\n" + canvas.width + "×" + canvas.height + " · " + (heap ? Math.round(heap / 1048576) : "–")
          + " MB\n" + buildId;
        sample = now;
        frames = 0;
      }
      requestAnimationFrame(update);
    };
    requestAnimationFrame(update);
  }
}
