"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { startBlowDetector } from "./blow-detector";
import { useMusic } from "./music";
import { createSnowGlobe, type SnowGlobeHandle } from "./scene";

/** What stands inside the globe: one scene, the same for everyone. */
const SCENE = "/scene/cabin.png";

type CameraState = "off" | "starting" | "on" | "error";

/**
 * The snow globe on the desk under the winter window.
 * The cabin is where everyone starts. A kept globe opens on its own object.
 * Shake it, blow on it (with the button or into the camera), and listen.
 */
export function SnowGlobe({ globeId }: { globeId?: string }) {
  const router = useRouter();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const handleRef = useRef<SnowGlobeHandle | null>(null);
  const [ready, setReady] = useState(false);
  const [description, setDescription] = useState("");
  const [drawing, setDrawing] = useState(false);
  const [drawError, setDrawError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [kept, setKept] = useState(false);
  const [listening, setListening] = useState(false);
  const [hearing, setHearing] = useState(false);
  const objectUrl = useRef<string | null>(null);
  const photoRef = useRef<HTMLInputElement>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const music = useMusic();
  const camera = useBlowCamera(() => handleRef.current?.blow());

  useEffect(() => {
    const handle = createSnowGlobe(canvasRef.current!, () => setReady(true));
    handleRef.current = handle;
    if (!globeId) handle.setObject(SCENE);

    const onKey = (event: KeyboardEvent) => {
      if (event.repeat || (event.target as HTMLElement).closest("button, input, textarea")) return;
      if (event.code === "Space") {
        event.preventDefault();
        handle.shake();
      } else if (event.code === "KeyB") {
        handle.blow();
      }
    };
    window.addEventListener("keydown", onKey);

    return () => {
      window.removeEventListener("keydown", onKey);
      handleRef.current = null;
      handle.dispose();
    };
  }, [globeId]);

  const toggleCamera = camera.toggle;
  const toggleMusic = music.toggle;
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.repeat || (event.target as HTMLElement).closest("button, input, textarea")) return;
      if (event.code === "KeyC") toggleCamera();
      else if (event.code === "KeyM") toggleMusic();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toggleCamera, toggleMusic]);

  const showObject = useCallback((src: string) => {
    handleRef.current?.setObject(src);
  }, []);

  const showCabin = useCallback(() => {
    setDrawError(null);
    setDescription("");
    if (globeId) {
      router.push("/");
      return;
    }
    if (objectUrl.current) {
      URL.revokeObjectURL(objectUrl.current);
      objectUrl.current = null;
    }
    showObject(SCENE);
  }, [globeId, router, showObject]);

  const copyLink = useCallback(async () => {
    if (!globeId) return;
    try {
      await navigator.clipboard.writeText(new URL(`/g/${globeId}`, window.location.origin).href);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setDrawError("Couldn't copy the link.");
    }
  }, [globeId]);

  const placeDrawing = useCallback(
    async (response: Response) => {
      if (!response.ok) {
        const data = (await response.json().catch(() => null)) as { error?: string } | null;
        throw new Error(data?.error ?? "The picture didn't come back.");
      }
      const keptId = response.headers.get("X-Globe-Id");
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
      objectUrl.current = url;
      showObject(url);
      if (keptId) {
        router.push(`/g/${keptId}`);
      } else {
        setDrawError("This drawing stays on this page. It was not kept.");
      }
    },
    [router, showObject],
  );

  const drawSubject = useCallback(
    async (subject: string) => {
      if (!subject || drawing) return;
      setDrawing(true);
      setDrawError(null);
      try {
        const response = await fetch("/api/object", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ description: subject }),
        });
        await placeDrawing(response);
      } catch (error) {
        setDrawError(error instanceof Error ? error.message : "The picture didn't come back.");
      } finally {
        setDrawing(false);
      }
    },
    [drawing, placeDrawing],
  );

  const draw = useCallback(() => drawSubject(description.trim()), [description, drawSubject]);

  const drawPhoto = useCallback(
    async (file: File) => {
      if (drawing) return;
      setDrawing(true);
      setDrawError(null);
      try {
        const body = new FormData();
        body.set("photo", file);
        const note = description.trim();
        if (note) body.set("description", note);
        const response = await fetch("/api/object", { method: "POST", body });
        await placeDrawing(response);
      } catch (error) {
        setDrawError(error instanceof Error ? error.message : "The picture didn't come back.");
      } finally {
        setDrawing(false);
      }
    },
    [description, drawing, placeDrawing],
  );

  const speak = useCallback(async () => {
    if (drawing || hearing) return;
    const active = recorderRef.current;
    if (active && active.state !== "inactive") {
      active.stop();
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setDrawError("The microphone is unavailable.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const preferred = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"].find((type) =>
        MediaRecorder.isTypeSupported(type),
      );
      const recorder = new MediaRecorder(stream, preferred ? { mimeType: preferred } : undefined);
      const chunks: Blob[] = [];
      recorderRef.current = recorder;
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) chunks.push(event.data);
      };
      recorder.onstop = () => {
        stream.getTracks().forEach((track) => track.stop());
        recorderRef.current = null;
        setListening(false);
        const audio = new Blob(chunks, { type: recorder.mimeType || "audio/webm" });
        if (audio.size === 0) {
          setDrawError("I didn't catch that. Try again.");
          return;
        }
        setHearing(true);
        const body = new FormData();
        body.set("audio", audio, "speech.webm");
        void fetch("/api/listen", { method: "POST", body })
          .then(async (response) => {
            const data = (await response.json().catch(() => null)) as { text?: string; error?: string } | null;
            if (!response.ok || !data?.text) {
              throw new Error(data?.error ?? "I didn't catch that. Try again.");
            }
            setDescription(data.text);
            await drawSubject(data.text);
          })
          .catch((error: unknown) => {
            setDrawError(error instanceof Error ? error.message : "I didn't catch that. Try again.");
          })
          .finally(() => setHearing(false));
      };
      recorder.start();
      setListening(true);
      setDrawError(null);
      window.setTimeout(() => {
        if (recorder.state !== "inactive") recorder.stop();
      }, 20_000);
    } catch {
      setDrawError("The microphone is unavailable.");
      setListening(false);
    }
  }, [drawing, drawSubject, hearing]);

  useEffect(() => {
    if (!globeId) return;
    const controller = new AbortController();
    (async () => {
      try {
        const response = await fetch(`/api/globes/${globeId}`, { signal: controller.signal });
        if (!response.ok) {
          setKept(false);
          setDrawError("That globe is not here.");
          handleRef.current?.setObject(SCENE);
          return;
        }
        const data = (await response.json()) as { description?: string };
        if (typeof data.description === "string") setDescription(data.description);
        handleRef.current?.setObject(`/api/globes/${globeId}/image`);
        setKept(true);
      } catch (error) {
        if (controller.signal.aborted) return;
        setKept(false);
        setDrawError(error instanceof Error ? error.message : "That globe is not here.");
        handleRef.current?.setObject(SCENE);
      }
    })();
    return () => controller.abort();
  }, [globeId]);

  useEffect(
    () => () => {
      if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
    },
    [],
  );

  return (
    <div className="relative h-dvh w-full overflow-hidden bg-background text-foreground">
      <canvas
        ref={canvasRef}
        aria-label="A paper-relief snow globe in front of a moonlit winter window"
        className={`block h-full w-full cursor-grab touch-none transition-opacity duration-700 ease-out motion-reduce:transition-none active:cursor-grabbing ${
          ready ? "opacity-100" : "opacity-0"
        }`}
      />

      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_50%_48%,transparent_48%,rgba(3,13,28,0.54)_100%)]" />

      <header className="pointer-events-none absolute inset-x-0 top-8 text-center sm:top-10 [@media(max-height:680px)]:top-4">
        <h1 className="globe-title text-[clamp(2.2rem,5.7vw,3.65rem)] leading-none text-shadow-[0_3px_16px_#07182e]">
          Snow Globe
        </h1>
        <p
          aria-live="polite"
          className="mt-3 text-[0.6875rem] font-bold uppercase tracking-[0.16em] text-[#c0d9ea] sm:text-xs"
        >
          {listening
            ? "Listening…"
            : hearing
              ? "Hearing…"
              : camera.state === "on"
                ? "Blow at the camera"
                : camera.state === "starting"
                  ? "Starting the camera…"
                  : camera.state === "error"
                    ? "Camera unavailable"
                    : "Drag to look around"}
        </p>
      </header>

      <CameraPreview
        videoRef={camera.videoRef}
        meterRef={camera.meterRef}
        visible={camera.state === "on"}
      />

      <div
        className={`pointer-events-none absolute inset-x-0 bottom-[max(1.5rem,env(safe-area-inset-bottom))] flex justify-center px-3 transition-all duration-500 motion-reduce:transition-none sm:bottom-9 [@media(max-height:760px)]:bottom-[max(0.75rem,env(safe-area-inset-bottom))] ${
          ready ? "translate-y-0 opacity-100" : "translate-y-3 opacity-0"
        }`}
      >
        <div className="pointer-events-auto flex w-full max-w-xl flex-col items-center gap-2">
          <form
            className="flex w-full items-center gap-1 rounded-md border border-[#5b7d9c] bg-[#0c2038] p-1.5 shadow-[0_3px_0_#050f1e,0_12px_30px_#030d1c,inset_0_0_0_2px_#182f47]"
            onSubmit={(event) => {
              event.preventDefault();
              void draw();
            }}
          >
            <button
              type="button"
              onClick={() => photoRef.current?.click()}
              disabled={drawing || listening || hearing}
              className="flex min-h-11 shrink-0 items-center rounded px-2.5 text-sm font-bold outline-none hover:bg-[#1b3c5d] focus-visible:ring-2 focus-visible:ring-[#ffc061] focus-visible:ring-offset-2 focus-visible:ring-offset-[#07182e] disabled:opacity-60"
            >
              Photo
            </button>
            <button
              type="button"
              onClick={() => void speak()}
              aria-pressed={listening}
              disabled={drawing || hearing}
              className={`flex min-h-11 shrink-0 items-center rounded px-2.5 text-sm font-bold outline-none focus-visible:ring-2 focus-visible:ring-[#ffc061] focus-visible:ring-offset-2 focus-visible:ring-offset-[#07182e] disabled:opacity-60 ${
                listening ? "bg-[#1b3c5d] text-[#ffc061]" : "hover:bg-[#1b3c5d]"
              }`}
            >
              {listening ? "Stop" : "Speak"}
            </button>
            <input
              ref={photoRef}
              type="file"
              accept="image/jpeg,image/png,image/webp,image/gif"
              className="sr-only"
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (file) void drawPhoto(file);
              }}
            />
            <label className="sr-only" htmlFor="object-description">
              Object to draw
            </label>
            <input
              id="object-description"
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              maxLength={200}
              placeholder="A cat, a cup of coffee, a train"
              disabled={drawing || listening || hearing}
              className="min-h-11 min-w-0 flex-1 rounded bg-transparent px-3 text-sm outline-none placeholder:text-[#c0d9ea]/70 focus-visible:ring-2 focus-visible:ring-[#ffc061] disabled:opacity-60"
            />
            <button
              type="submit"
              disabled={drawing || listening || hearing || description.trim().length === 0}
              className="flex min-h-11 shrink-0 items-center rounded bg-[#ffc061] px-3 text-sm font-bold text-[#07182e] outline-none hover:bg-[#ffd48f] focus-visible:ring-2 focus-visible:ring-[#ffc061] focus-visible:ring-offset-2 focus-visible:ring-offset-[#07182e] disabled:opacity-60"
            >
              {drawing ? "Drawing…" : hearing ? "Hearing…" : "Draw"}
            </button>
            <button
              type="button"
              onClick={showCabin}
              className="flex min-h-11 shrink-0 items-center rounded px-3 text-sm font-bold outline-none hover:bg-[#1b3c5d] focus-visible:ring-2 focus-visible:ring-[#ffc061] focus-visible:ring-offset-2 focus-visible:ring-offset-[#07182e]"
            >
              Cabin
            </button>
          </form>
          {kept ? (
            <button
              type="button"
              onClick={() => void copyLink()}
              className="text-xs font-bold text-[#ffc061] underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ffc061]"
            >
              {copied ? "Link copied" : "Copy link"}
            </button>
          ) : null}
          {drawError ? (
            <p className="text-center text-xs font-bold text-[#ffc061]" role="alert">
              {drawError}
            </p>
          ) : null}
        <div className="relative flex max-w-full items-center gap-1 rounded-md border border-[#5b7d9c] bg-[#0c2038] p-1.5 shadow-[0_3px_0_#050f1e,0_12px_30px_#030d1c,inset_0_0_0_2px_#182f47]">
          <ControlButton
            label="Shake"
            hint="Space"
            primary
            onClick={() => handleRef.current?.shake()}
          >
            <path d="M12 4.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13Z" />
            <path d="M7.5 19.5h9M3 8.5c-.8 1.6-.8 3.4 0 5M21 8.5c.8 1.6.8 3.4 0 5" />
          </ControlButton>
          <span className="h-5 w-px shrink-0 bg-[#60809a]/35" />
          <ControlButton
            label="Blow"
            hint="B"
            onClick={() => handleRef.current?.blow()}
          >
            <path d="M3 9h10.5a2.75 2.75 0 1 0-2.6-3.6M3 13h15a2.5 2.5 0 1 1-2.4 3.2M3 17h7.5" />
          </ControlButton>
          <ControlButton
            label="Camera"
            hint="C"
            pressed={camera.state === "on" || camera.state === "starting"}
            onClick={camera.toggle}
          >
            <path d="M3.5 8.5A1.5 1.5 0 0 1 5 7h2.2l1.3-2h7l1.3 2H19a1.5 1.5 0 0 1 1.5 1.5v9A1.5 1.5 0 0 1 19 19H5a1.5 1.5 0 0 1-1.5-1.5Z" />
            <circle cx="12" cy="12.75" r="3.25" />
          </ControlButton>
          <span className="h-5 w-px shrink-0 bg-[#60809a]/35" />
          <ControlButton label="Music" hint="M" pressed={music.on} onClick={music.toggle}>
            <path d="M9 17.5V6l10-2v11.5" />
            <circle cx="6.5" cy="17.5" r="2.5" />
            <circle cx="16.5" cy="15.5" r="2.5" />
            {!music.on && <path d="M4 4l16 16" />}
          </ControlButton>
        </div>
        </div>
      </div>
    </div>
  );
}

/**
 * Camera-driven blowing: turns the camera on and off and feeds detected blows
 * to onBlow. The meter element's --level is set every frame, outside React.
 */
function useBlowCamera(onBlow: () => void) {
  const [state, setState] = useState<CameraState>("off");
  const videoRef = useRef<HTMLVideoElement>(null);
  const meterRef = useRef<HTMLDivElement>(null);
  const controllerRef = useRef<AbortController | null>(null);
  const onBlowRef = useRef(onBlow);
  useEffect(() => {
    onBlowRef.current = onBlow;
  }, [onBlow]);

  const toggle = useCallback(() => {
    if (controllerRef.current) {
      controllerRef.current.abort();
      controllerRef.current = null;
      setState("off");
      return;
    }
    const controller = new AbortController();
    controllerRef.current = controller;
    setState("starting");
    startBlowDetector({
      video: videoRef.current!,
      signal: controller.signal,
      onBlow: () => onBlowRef.current(),
      onLevel: (level) => {
        meterRef.current?.style.setProperty("--level", String(level ?? 0));
        meterRef.current?.toggleAttribute("data-no-face", level === null);
      },
    }).then(
      () => {
        if (!controller.signal.aborted) setState("on");
      },
      (error) => {
        if (controller.signal.aborted) return;
        console.warn("Camera blow detection failed", error);
        controllerRef.current = null;
        setState("error");
      },
    );
  }, []);

  useEffect(() => () => controllerRef.current?.abort(), []);

  return { state, toggle, videoRef, meterRef };
}

/** Small mirrored camera view with a ring that fills as you blow. */
function CameraPreview({
  videoRef,
  meterRef,
  visible,
}: {
  videoRef: React.RefObject<HTMLVideoElement | null>;
  meterRef: React.RefObject<HTMLDivElement | null>;
  visible: boolean;
}) {
  return (
    <div
      ref={meterRef}
      aria-hidden="true"
      className={`group pointer-events-none absolute right-4 top-4 h-20 w-20 rounded-full p-[3px] transition-opacity duration-300 motion-reduce:transition-none sm:right-6 sm:top-6 sm:h-24 sm:w-24 ${
        visible ? "opacity-100" : "opacity-0"
      }`}
      style={{
        background:
          "conic-gradient(#ffc061 calc(var(--level, 0) * 360deg), #5b7d9c55 0)",
      }}
    >
      <video
        ref={videoRef}
        muted
        playsInline
        className="h-full w-full -scale-x-100 rounded-full bg-[#0c2038] object-cover group-data-[no-face]:opacity-40"
      />
    </div>
  );
}

function ControlButton({
  label,
  hint,
  onClick,
  primary = false,
  pressed,
  children,
}: {
  label: string;
  hint: string;
  onClick: () => void;
  primary?: boolean;
  pressed?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={pressed}
      className={`flex min-h-11 shrink-0 items-center gap-1.5 rounded px-2.5 text-sm font-bold outline-none transition-colors focus-visible:ring-2 focus-visible:ring-[#ffc061] focus-visible:ring-offset-2 focus-visible:ring-offset-[#07182e] sm:gap-2.5 sm:px-4 ${
        primary
          ? "bg-[#ffc061] text-[#07182e] hover:bg-[#ffd48f]"
          : pressed
            ? "bg-[#1b3c5d] text-[#ffc061] hover:bg-[#244a70]"
            : "hover:bg-[#1b3c5d]"
      }`}
    >
      <svg
        viewBox="0 0 24 24"
        aria-hidden="true"
        className="h-[18px] w-[18px] fill-none stroke-current"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {children}
      </svg>
      {label}
      <kbd className="hidden rounded-sm border border-current px-1.5 py-px globe-shortcut text-[0.68rem] opacity-65 sm:inline">
        {hint}
      </kbd>
    </button>
  );
}
