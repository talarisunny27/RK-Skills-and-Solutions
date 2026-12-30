"use client";

import { useState, useEffect, useLayoutEffect, useCallback, useRef } from "react";
import { useParams, useRouter } from "next/navigation";
import { ExamQuestion, ExamSettings, ExamSubmitResponse, MyExamResult, QuestionResult, RankAnalysis, SectionResult } from "@/app/lib/types";
import { useUser } from "@clerk/nextjs";
import {
    Clock, CheckCircle2, AlertCircle, X, ChevronLeft,
    Bookmark, Trash2, Send, Trophy, Target, ListChecks, Video, ShieldAlert,
    Printer, Lightbulb, TrendingUp, TrendingDown, ClipboardCheck, LayoutGrid, Save
} from "lucide-react";
import {
    QuestionStatus, STATUS_META, countStatuses, PaletteLegend, PaletteGrid, QuestionPaletteSheet,
} from "./QuestionPalette";
import RankAnalysisCard, { normalizeRankAnalysis } from "./RankAnalysisCard";
import {
    DEFAULT_MARKS_PER_CORRECT, DEFAULT_NEGATIVE_MARKS_PER_WRONG, Scoring,
    formatMarks, formatSignedMarks, normalizeScoring, scoringRuleText,
} from "@/app/lib/exam-format";

// Used until /info answers, and whenever it fails or comes from an older backend without settings:
// the strictest rules, i.e. today's behaviour.
const STRICT_SETTINGS: ExamSettings = {
    cameraProctoring: true,
    fullscreenLockdown: true,
    minSecondsPerQuestion: 5,
    showSolutions: false,
    marksPerCorrect: DEFAULT_MARKS_PER_CORRECT,
    negativeMarksPerWrong: DEFAULT_NEGATIVE_MARKS_PER_WRONG,
};

function normalizeSettings(raw: any): ExamSettings {
    if (!raw || typeof raw !== "object") return STRICT_SETTINGS;
    const secs = Number(raw.minSecondsPerQuestion);
    return {
        cameraProctoring: typeof raw.cameraProctoring === "boolean" ? raw.cameraProctoring : true,
        fullscreenLockdown: typeof raw.fullscreenLockdown === "boolean" ? raw.fullscreenLockdown : true,
        minSecondsPerQuestion: Number.isFinite(secs) ? Math.min(120, Math.max(0, Math.round(secs))) : 5,
        showSolutions: raw.showSolutions === true,
        ...normalizeScoring(raw),
    };
}

/** The exam hall the student came from (same-origin referrer /programs/{code}), for the "not open yet" screen. */
function hallFromReferrer(): string | null {
    if (typeof document === "undefined" || !document.referrer) return null;
    try {
        const ref = new URL(document.referrer);
        if (ref.origin !== window.location.origin) return null;
        return /^\/programs\/[^/]+\/?$/.test(ref.pathname) ? ref.pathname : null;
    } catch {
        return null;
    }
}

/** iPhone Safari (and some embedded browsers) can't put a page in fullscreen at all. */
function fullscreenAvailable(): boolean {
    return typeof document !== "undefined"
        && document.fullscreenEnabled === true
        && typeof document.documentElement.requestFullscreen === "function";
}

function formatTime(secs: number) {
    const m = Math.floor(secs / 60).toString().padStart(2, "0");
    const s = (secs % 60).toString().padStart(2, "0");
    return `${m}:${s}`;
}

// Loads TensorFlow.js / coco-ssd from a CDN as a plain <script> tag rather than an
// npm import — face-api.js bundles its own pinned, ancient @tensorflow/tfjs-core,
// and webpack resolving a modern one alongside it for coco-ssd breaks the build.
// A CDN <script> tag runs as a separate global script, so it never touches webpack's
// module graph at all.
function loadScriptOnce(src: string): Promise<void> {
    return new Promise((resolve, reject) => {
        if (document.querySelector(`script[src="${src}"]`)) {
            resolve();
            return;
        }
        const script = document.createElement("script");
        script.src = src;
        script.async = true;
        script.onload = () => resolve();
        script.onerror = () => reject(new Error(`Failed to load ${src}`));
        document.head.appendChild(script);
    });
}

export default function ExamPage() {
    const { assessmentId } = useParams<{ assessmentId: string }>();
    const router = useRouter();
    const { user } = useUser();

    const [questions, setQuestions] = useState<ExamQuestion[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    // v4: the exam's opening time hasn't come yet (403 EXAM_NOT_OPEN from questions): message to show.
    const [notOpenMessage, setNotOpenMessage] = useState<string | null>(null);

    const [currentIdx, setCurrentIdx] = useState(0);
    const [answers, setAnswers] = useState<Record<number, string>>({});
    const [statuses, setStatuses] = useState<Record<number, QuestionStatus>>({});
    const [timeLeft, setTimeLeft] = useState(0);
    const [phase, setPhase] = useState<"instructions" | "exam" | "submitting" | "results">("instructions");
    const [confirmSubmit, setConfirmSubmit] = useState(false);
    // Mobile/tablet question palette (bottom sheet); the desktop sidebar is always visible.
    const [paletteOpen, setPaletteOpen] = useState(false);
    const [result, setResult] = useState<ExamSubmitResponse | null>(null);
    const [durationMinutes, setDurationMinutes] = useState(60);
    // Program exams send students back to their program folder instead of the general list.
    const [backHref, setBackHref] = useState("/assessments");

    const [proctorError, setProctorError] = useState<string | null>(null);
    const [starting, setStarting] = useState(false);
    const [violations, setViolations] = useState(0);
    const [violationMessage, setViolationMessage] = useState<string | null>(null);
    const [fullscreenExitCountdown, setFullscreenExitCountdown] = useState<number | null>(null);
    const FULLSCREEN_GRACE_SECONDS = 10;
    const [navBlockedMessage, setNavBlockedMessage] = useState<string | null>(null);
    const [sessionEnded, setSessionEnded] = useState(false);

    // Per-exam rules from /info (strict defaults until it answers or if it fails).
    const [settings, setSettings] = useState<ExamSettings>(STRICT_SETTINGS);
    const settingsRef = useRef<ExamSettings>(STRICT_SETTINGS);
    const [infoLoaded, setInfoLoaded] = useState(false);
    const [examTitle, setExamTitle] = useState<string | null>(null);
    const [programCode, setProgramCode] = useState<string | null>(null);
    // v4: staff tester (any time, unlimited attempts) — from /info.
    const [tester, setTester] = useState(false);
    // True only when fullscreen lockdown is on AND this browser can do fullscreen; decided at start.
    const fullscreenEnforcedRef = useRef(false);
    // Results: "submit" = just submitted here, "saved" = loaded from my-result.
    const [resultSource, setResultSource] = useState<"submit" | "saved">("submit");
    const [answersAvailable, setAnswersAvailable] = useState(true);
    const [alreadySubmitted, setAlreadySubmitted] = useState<string | null>(null);
    const [loadingLabel, setLoadingLabel] = useState("Loading questions...");

    const timerRef = useRef<NodeJS.Timeout | null>(null);
    // Long-lived callbacks (timer, phone detection) must submit the CURRENT answers, not the ones
    // captured when the exam started, so they go through these refs instead of closing over state.
    const answersRef = useRef<Record<number, string>>({});
    const handleSubmitRef = useRef<(auto?: boolean) => void>(() => {});
    const submittingRef = useRef(false);        // only one submission at a time (timer, phone and fullscreen can race)
    const examDeadlineRef = useRef<number | null>(null); // wall-clock end of the exam, survives re-renders
    const timeUpSubmittedRef = useRef(false);   // time-up auto-submit fires once, never in a retry loop
    const streamRef = useRef<MediaStream | null>(null);
    const videoRef = useRef<HTMLVideoElement | null>(null);
    const violationTimeoutRef = useRef<NodeJS.Timeout | null>(null);
    const sessionTokenRef = useRef<string | null>(null);

    const registerViolation = useCallback((message: string) => {
        setViolations(v => v + 1);
        setViolationMessage(message);
        if (violationTimeoutRef.current) clearTimeout(violationTimeoutRef.current);
        violationTimeoutRef.current = setTimeout(() => setViolationMessage(null), 4000);
    }, []);

    const stopProctoring = useCallback(() => {
        streamRef.current?.getTracks().forEach(t => t.stop());
        streamRef.current = null;
        if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    }, []);

    const endSessionLock = useCallback(() => {
        if (!sessionTokenRef.current) return;
        const token = sessionTokenRef.current;
        sessionTokenRef.current = null;
        fetch(`/api/exam/${assessmentId}/session/end`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ sessionToken: token }),
            keepalive: true,
        }).catch(() => {});
    }, [assessmentId]);

    const startExam = useCallback(async () => {
        setProctorError(null);
        setStarting(true);
        const rules = settingsRef.current;
        // Devices that can't do fullscreen at all (e.g. iPhone Safari) keep the tab-switch/copy
        // flags but must never get the fullscreen-exit auto-submit countdown.
        fullscreenEnforcedRef.current = rules.fullscreenLockdown && fullscreenAvailable();

        // Fullscreen must be requested first, synchronously off the click's user
        // activation — any awaited call (camera permission, network) before it
        // causes browsers to silently reject requestFullscreen().
        if (fullscreenEnforcedRef.current) {
            try {
                await document.documentElement.requestFullscreen();
            } catch {
                // some browsers may still block programmatic fullscreen; the lockdown
                // effect below detects this and forces the resume/auto-submit flow
            }
        }

        if (rules.cameraProctoring) {
            try {
                const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
                streamRef.current = stream;
            } catch {
                setProctorError("Camera and microphone access is required to start the exam. Please allow access and try again.");
                if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
                setStarting(false);
                return;
            }
        }
        try {
            const res = await fetch(`/api/exam/${assessmentId}/session/start`, { method: "POST" });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) {
                setProctorError(data.error || "This exam is already in progress in another browser tab or device.");
                stopProctoring();
                setStarting(false);
                return;
            }
            sessionTokenRef.current = data.sessionToken;
        } catch {
            setProctorError("Could not verify exam session. Please check your connection and try again.");
            stopProctoring();
            setStarting(false);
            return;
        }

        setStarting(false);
        setPhase("exam");
    }, [assessmentId, stopProctoring]);

    // Exam lockdown: block copy/paste, devtools shortcuts, tab-switch, back navigation, and enforce fullscreen
    useEffect(() => {
        if (phase !== "exam") return;
        // Exam rules: lockdown off → no fullscreen and no lockdown listeners at all.
        if (!settings.fullscreenLockdown) return;
        const enforceFullscreen = fullscreenEnforcedRef.current;

        // If fullscreen didn't actually engage (browser silently blocked it), don't
        // let the exam run unprotected — kick off the same resume/auto-submit flow.
        // Only where fullscreen is possible at all; elsewhere this would auto-submit within seconds.
        if (enforceFullscreen && !document.fullscreenElement) {
            registerViolation("Fullscreen could not be enabled.");
            setFullscreenExitCountdown(FULLSCREEN_GRACE_SECONDS);
        }

        const blockEvent = (e: Event) => e.preventDefault();

        const blockKeys = (e: KeyboardEvent) => {
            const key = e.key.toLowerCase();
            const blockedCombo =
                ((e.ctrlKey || e.metaKey) && ["c", "v", "x", "a", "p", "u", "s"].includes(key)) ||
                (e.ctrlKey && e.shiftKey && ["i", "j", "c"].includes(key)) ||
                key === "f12" || key === "printscreen";
            if (blockedCombo) {
                e.preventDefault();
                registerViolation("Restricted action detected and blocked.");
            }
        };

        const handleVisibility = () => {
            if (document.hidden) registerViolation("You switched away from the exam tab.");
        };
        const handleBlur = () => registerViolation("Exam window lost focus.");

        const handleFullscreenChange = () => {
            if (!enforceFullscreen) return;
            if (!document.fullscreenElement) {
                registerViolation("Fullscreen was exited.");
                setFullscreenExitCountdown(FULLSCREEN_GRACE_SECONDS);
            } else {
                setFullscreenExitCountdown(null);
            }
        };

        const handleBeforeUnload = (e: BeforeUnloadEvent) => {
            e.preventDefault();
            e.returnValue = "";
        };

        window.history.pushState(null, "", window.location.href);
        const handlePopState = () => {
            window.history.pushState(null, "", window.location.href);
            registerViolation("Navigation away from the exam is not allowed.");
        };

        document.addEventListener("contextmenu", blockEvent);
        document.addEventListener("copy", blockEvent);
        document.addEventListener("cut", blockEvent);
        document.addEventListener("paste", blockEvent);
        document.addEventListener("keydown", blockKeys);
        document.addEventListener("visibilitychange", handleVisibility);
        window.addEventListener("blur", handleBlur);
        document.addEventListener("fullscreenchange", handleFullscreenChange);
        window.addEventListener("beforeunload", handleBeforeUnload);
        window.addEventListener("popstate", handlePopState);

        return () => {
            document.removeEventListener("contextmenu", blockEvent);
            document.removeEventListener("copy", blockEvent);
            document.removeEventListener("cut", blockEvent);
            document.removeEventListener("paste", blockEvent);
            document.removeEventListener("keydown", blockKeys);
            document.removeEventListener("visibilitychange", handleVisibility);
            window.removeEventListener("blur", handleBlur);
            document.removeEventListener("fullscreenchange", handleFullscreenChange);
            window.removeEventListener("beforeunload", handleBeforeUnload);
            window.removeEventListener("popstate", handlePopState);
        };
    }, [phase, registerViolation, settings.fullscreenLockdown]);

    // Without lockdown, still warn before an accidental refresh/close (it would lose the answers).
    useEffect(() => {
        if (phase !== "exam" || settings.fullscreenLockdown) return;
        const handleBeforeUnload = (e: BeforeUnloadEvent) => {
            e.preventDefault();
            e.returnValue = "";
        };
        window.addEventListener("beforeunload", handleBeforeUnload);
        return () => window.removeEventListener("beforeunload", handleBeforeUnload);
    }, [phase, settings.fullscreenLockdown]);

    // Fullscreen was exited (e.g. Esc key, which browsers always allow and cannot be
    // blocked) — give the student a short grace window to resume, then auto-submit.
    useEffect(() => {
        if (phase !== "exam" || fullscreenExitCountdown === null) return;
        if (fullscreenExitCountdown <= 0) {
            handleSubmitRef.current(true);
            return;
        }
        const t = setTimeout(() => {
            setFullscreenExitCountdown(c => (c === null ? null : c - 1));
        }, 1000);
        return () => clearTimeout(t);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [fullscreenExitCountdown, phase]);

    const resumeFullscreen = useCallback(async () => {
        try {
            await document.documentElement.requestFullscreen();
            setFullscreenExitCountdown(null);
        } catch {
            registerViolation("Unable to re-enter fullscreen. Click Resume again.");
        }
    }, [registerViolation]);

    useEffect(() => () => stopProctoring(), [stopProctoring]);

    // Session heartbeat: proves to the server this tab/device still owns the exam
    // session. If another tab or device starts the same exam, this heartbeat starts
    // failing (409) and the session here is locked out.
    useEffect(() => {
        if (phase !== "exam") return;
        const iv = setInterval(async () => {
            if (!sessionTokenRef.current) return;
            try {
                const res = await fetch(`/api/exam/${assessmentId}/session/heartbeat`, {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ sessionToken: sessionTokenRef.current }),
                });
                if (!res.ok) {
                    sessionTokenRef.current = null;
                    clearInterval(timerRef.current!);
                    stopProctoring();
                    setSessionEnded(true);
                }
            } catch {
                // transient network hiccup; don't lock the student out over one failed beat
            }
        }, 8000);
        return () => clearInterval(iv);
    }, [phase, assessmentId, stopProctoring]);

    // Attach the camera stream once the video element mounts in the exam phase
    useEffect(() => {
        if (phase === "exam" && videoRef.current && streamRef.current) {
            videoRef.current.srcObject = streamRef.current;
        }
    }, [phase]);

    // Face-presence monitoring: flags when no face or more than one face is visible
    // for several consecutive checks in a row (avoids false positives from a single
    // blurry/misaligned frame, e.g. blinking or a brief head turn).
    const faceStatusRef = useRef<"ok" | "no-face" | "multi-face">("ok");
    useEffect(() => {
        if (phase !== "exam" || !settings.cameraProctoring) return;
        let cancelled = false;
        let intervalId: ReturnType<typeof setInterval> | undefined;
        let noFaceStreak = 0;
        let multiFaceStreak = 0;
        const STREAK_THRESHOLD = 3;

        (async () => {
            const faceapi = await import("face-api.js");
            await faceapi.nets.tinyFaceDetector.loadFromUri("/models");
            if (cancelled) return;

            intervalId = setInterval(async () => {
                if (!videoRef.current || videoRef.current.readyState < 2) return;
                const detections = await faceapi.detectAllFaces(
                    videoRef.current,
                    new faceapi.TinyFaceDetectorOptions({ inputSize: 416, scoreThreshold: 0.3 })
                );

                if (detections.length === 0) {
                    noFaceStreak += 1;
                    multiFaceStreak = 0;
                    if (noFaceStreak >= STREAK_THRESHOLD && faceStatusRef.current !== "no-face") {
                        faceStatusRef.current = "no-face";
                        registerViolation("No face detected in camera frame.");
                    }
                } else if (detections.length > 1) {
                    multiFaceStreak += 1;
                    noFaceStreak = 0;
                    if (multiFaceStreak >= STREAK_THRESHOLD && faceStatusRef.current !== "multi-face") {
                        faceStatusRef.current = "multi-face";
                        registerViolation("Multiple faces detected in camera frame.");
                    }
                } else {
                    noFaceStreak = 0;
                    multiFaceStreak = 0;
                    faceStatusRef.current = "ok";
                }
            }, 3000);
        })();

        return () => {
            cancelled = true;
            if (intervalId) clearInterval(intervalId);
            faceStatusRef.current = "ok";
        };
    }, [phase, registerViolation, settings.cameraProctoring]);

    // Mobile-phone detection: runs an object-detection model on the same camera feed
    // to catch a phone being held up in frame (e.g. to photograph the screen or notes).
    // A phone physically photographing the monitor from outside the browser can't be
    // detected by any web page — this only catches the phone appearing in view.
    useEffect(() => {
        if (phase !== "exam" || !settings.cameraProctoring) return;
        let cancelled = false;
        let intervalId: ReturnType<typeof setInterval> | undefined;
        let phoneStreak = 0;
        let submitted = false;
        const STREAK_THRESHOLD = 2;

        (async () => {
            await loadScriptOnce("https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@4.22.0/dist/tf.min.js");
            await loadScriptOnce("https://cdn.jsdelivr.net/npm/@tensorflow-models/coco-ssd@2.2.3/dist/coco-ssd.min.js");
            if (cancelled) return;
            const cocoSsd = (window as any).cocoSsd;
            const model = await cocoSsd.load({ base: "lite_mobilenet_v2" });
            if (cancelled) return;

            intervalId = setInterval(async () => {
                if (submitted || !videoRef.current || videoRef.current.readyState < 2) return;
                const predictions = await model.detect(videoRef.current);
                const phone = predictions.find(p => p.class === "cell phone" && p.score > 0.6);

                if (phone) {
                    phoneStreak += 1;
                    if (phoneStreak >= STREAK_THRESHOLD) {
                        submitted = true;
                        registerViolation("Mobile phone detected in camera frame. Auto-submitting exam.");
                        handleSubmitRef.current(true);
                    }
                } else {
                    phoneStreak = 0;
                }
            }, 3000);
        })();

        return () => {
            cancelled = true;
            if (intervalId) clearInterval(intervalId);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [phase, registerViolation, settings.cameraProctoring]);

    // The student's stored attempt (analysis report): "View your result" and /exam/{id}?view=result.
    const loadMyResult = useCallback(async () => {
        setLoading(true);
        setError(null);
        setAlreadySubmitted(null);
        try {
            const res = await fetch(`/api/exam/${assessmentId}/my-result`, { cache: "no-store" });
            const data = await res.json().catch(() => null);
            if (!res.ok || !data) {
                setError(data?.error || "Couldn't load your result. Please try again.");
                return;
            }
            const saved = data as MyExamResult;
            if (Array.isArray(saved.questions)) setQuestions(saved.questions);
            setAnswersAvailable(saved.answersAvailable !== false);
            setResultSource("saved");
            setResult(saved);
            setPhase("results");
        } catch {
            setError("Couldn't load your result. Please try again.");
        } finally {
            setLoading(false);
        }
    }, [assessmentId]);

    // Fetch questions (or, with ?view=result, the stored result) and the exam info + rules
    useEffect(() => {
        const viewResult = new URLSearchParams(window.location.search).get("view") === "result";
        if (viewResult) {
            setLoadingLabel("Loading your result...");
            loadMyResult();
        } else {
            fetch(`/api/exam/${assessmentId}/questions`)
                .then(async r => {
                    const data = await r.json().catch(() => null);
                    if (!r.ok) {
                        // 409 = this one-attempt exam was already submitted: offer the result instead of a dead end.
                        if (r.status === 409) setAlreadySubmitted(data?.error || "You have already submitted this exam.");
                        // 403 EXAM_NOT_OPEN = before its opening time: a friendly wait screen, not an error.
                        else if (data?.code === "EXAM_NOT_OPEN") {
                            setNotOpenMessage(data?.error || "This exam hasn't opened yet.");
                            const hall = hallFromReferrer();
                            if (hall) setBackHref(hall);
                            else setBackHref(prev => (prev === "/assessments" ? "/programs" : prev));
                        }
                        else setError(data?.error || "Failed to load questions.");
                        setLoading(false);
                        return;
                    }
                    setQuestions(Array.isArray(data) ? data : []);
                    setLoading(false);
                })
                .catch(() => { setError("Failed to load questions."); setLoading(false); });
        }

        // Fetch assessment duration, title and per-exam rules
        fetch(`/api/exam/${assessmentId}/info`)
            .then(r => (r.ok ? r.json() : null))
            .then((data: any) => {
                if (typeof data?.duration === "number" && data.duration > 0) setDurationMinutes(data.duration);
                if (typeof data?.title === "string" && data.title) setExamTitle(data.title);
                if (typeof data?.programCode === "string" && data.programCode) {
                    setProgramCode(data.programCode);
                    setBackHref(`/programs/${encodeURIComponent(data.programCode)}`);
                }
                setTester(data?.tester === true);
                const rules = data ? normalizeSettings(data.settings) : STRICT_SETTINGS;
                settingsRef.current = rules;
                setSettings(rules);
            })
            .catch(() => {})
            .finally(() => setInfoLoaded(true));
    }, [assessmentId, loadMyResult]);

    // Exam timer. Counts down to a fixed wall-clock deadline (set once when the exam starts), so a
    // throttled background tab or a failed submit cannot stretch or reset the exam time. When time is up
    // it submits once, with the latest answers, outside any state updater (updaters must stay pure).
    useEffect(() => {
        if (phase !== "exam") return;
        if (examDeadlineRef.current === null) {
            examDeadlineRef.current = Date.now() + durationMinutes * 60 * 1000;
        }
        const deadline = examDeadlineRef.current;
        const tick = () => {
            const remaining = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
            setTimeLeft(remaining);
            if (remaining === 0) {
                clearInterval(timerRef.current!);
                if (!timeUpSubmittedRef.current) {
                    timeUpSubmittedRef.current = true;
                    handleSubmitRef.current(true);
                }
            }
        };
        tick();
        timerRef.current = setInterval(tick, 1000);
        return () => clearInterval(timerRef.current!);
        // durationMinutes is read only when the deadline is first set.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [phase]);

    const sections = [...new Set(questions.map(q => q.section))];
    const questionsBySection = sections.map(s => questions.filter(q => q.section === s));

    const currentQ = questions[currentIdx];
    const currentSection = currentQ?.section;

    // Per-exam rule; 0 = no cooldown and no "Please wait" message.
    const NAV_COOLDOWN_MS = settings.minSecondsPerQuestion * 1000;
    const lastNavAtRef = useRef<number>(0);
    const navBlockedTimeoutRef = useRef<NodeJS.Timeout | null>(null);

    const canNavigate = useCallback(() => {
        const now = Date.now();
        const elapsed = now - lastNavAtRef.current;
        if (NAV_COOLDOWN_MS > 0 && elapsed < NAV_COOLDOWN_MS) {
            const remaining = Math.ceil((NAV_COOLDOWN_MS - elapsed) / 1000);
            setNavBlockedMessage(`Please wait ${remaining}s before moving to another question.`);
            if (navBlockedTimeoutRef.current) clearTimeout(navBlockedTimeoutRef.current);
            navBlockedTimeoutRef.current = setTimeout(() => setNavBlockedMessage(null), 1500);
            return false;
        }
        lastNavAtRef.current = now;
        return true;
    }, [NAV_COOLDOWN_MS]);

    /** Returns false when the navigation cooldown refused the move. */
    const goTo = (idx: number): boolean => {
        if (idx === currentIdx) return true;
        if (!canNavigate()) return false;
        if (currentQ) {
            setStatuses(prev => ({
                ...prev,
                [currentQ.id]: prev[currentQ.id] === "answered" || prev[currentQ.id] === "answered-marked"
                    ? prev[currentQ.id]
                    : "not-answered"
            }));
        }
        setCurrentIdx(idx);
        return true;
    };

    const selectOption = (opt: string) => {
        if (!currentQ) return;
        setAnswers(prev => ({ ...prev, [currentQ.id]: opt }));
        setStatuses(prev => ({
            ...prev,
            [currentQ.id]: prev[currentQ.id] === "marked" || prev[currentQ.id] === "answered-marked"
                ? "answered-marked" : "answered"
        }));
    };

    const clearAnswer = () => {
        if (!currentQ) return;
        setAnswers(prev => { const n = { ...prev }; delete n[currentQ.id]; return n; });
        setStatuses(prev => ({ ...prev, [currentQ.id]: "not-answered" }));
    };

    const markAndNext = () => {
        if (!currentQ) return;
        setStatuses(prev => ({
            ...prev,
            [currentQ.id]: answers[currentQ.id] ? "answered-marked" : "marked"
        }));
        if (currentIdx < questions.length - 1 && canNavigate()) setCurrentIdx(currentIdx + 1);
    };

    const saveAndNext = () => {
        if (!currentQ) return;
        setStatuses(prev => ({ ...prev, [currentQ.id]: answers[currentQ.id] ? "answered" : "not-answered" }));
        if (currentIdx < questions.length - 1 && canNavigate()) setCurrentIdx(currentIdx + 1);
    };

    const handleSubmit = useCallback(async (auto = false) => {
        if (!auto && !confirmSubmit) { setConfirmSubmit(true); return; }
        if (submittingRef.current) return;
        submittingRef.current = true;
        clearInterval(timerRef.current!);
        stopProctoring();
        endSessionLock();
        setPhase("submitting");
        setConfirmSubmit(false);
        try {
            const res = await fetch(`/api/exam/${assessmentId}/submit`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ answers: answersRef.current }),
            });
            if (!res.ok) {
                const errData = await res.json().catch(() => ({}));
                throw new Error(errData?.error || `Server error (${res.status})`);
            }
            const data: ExamSubmitResponse = await res.json();
            setResult(data);
            setPhase("results");
        } catch (err: any) {
            submittingRef.current = false;
            setError(err.message || "Submission failed. Please try again.");
            setPhase("exam");
        }
    }, [assessmentId, confirmSubmit, stopProctoring, endSessionLock]);

    // Keep the refs pointing at the latest answers / submit function before any timer can fire.
    useLayoutEffect(() => {
        answersRef.current = answers;
    }, [answers]);
    useLayoutEffect(() => {
        handleSubmitRef.current = handleSubmit;
    }, [handleSubmit]);

    // Rank refresh for the report: refetches my-result and hands back only the rank block.
    const refreshRank = async (): Promise<RankAnalysis | null> => {
        try {
            const res = await fetch(`/api/exam/${assessmentId}/my-result`, { cache: "no-store" });
            if (!res.ok) return null;
            const data = await res.json().catch(() => null);
            return normalizeRankAnalysis(data?.rankAnalysis);
        } catch {
            return null;
        }
    };

    if (loading) return (
        <div className="fixed inset-0 bg-gray-50 flex items-center justify-center">
            <div className="text-center space-y-4">
                <div className="w-12 h-12 border-4 border-indigo-600 border-t-transparent rounded-full animate-spin mx-auto" />
                <p className="text-gray-500 font-medium">{loadingLabel}</p>
            </div>
        </div>
    );

    // Before the exam's opening time (403 EXAM_NOT_OPEN): a calm wait screen with a way back to the hall.
    if (notOpenMessage) return (
        <div className="fixed inset-0 bg-gray-50 flex items-center justify-center p-4">
            <div className="bg-white rounded-3xl shadow-xl max-w-sm w-full p-8 text-center space-y-4">
                <div className="w-14 h-14 bg-amber-100 rounded-2xl flex items-center justify-center mx-auto">
                    <Clock className="w-7 h-7 text-amber-600" />
                </div>
                <h1 className="text-xl font-black text-gray-900">Not open yet</h1>
                <p className="text-sm font-semibold text-gray-700">{notOpenMessage}</p>
                <p className="text-xs text-gray-500">
                    The &quot;Start exam&quot; button appears in the exam hall at the opening time.
                </p>
                <div className="flex flex-col gap-3 pt-2">
                    <button
                        type="button"
                        onClick={() => router.push(backHref)}
                        className="w-full py-3 bg-indigo-600 text-white rounded-xl font-black hover:bg-indigo-700 transition-all shadow-lg shadow-indigo-200"
                    >
                        Back to exam hall
                    </button>
                    <button
                        type="button"
                        onClick={() => window.location.reload()}
                        className="w-full py-3 border border-gray-200 rounded-xl font-bold text-gray-600 hover:bg-gray-50 transition-all"
                    >
                        Check again
                    </button>
                </div>
            </div>
        </div>
    );

    if (error) return (
        <div className="fixed inset-0 bg-gray-50 flex items-center justify-center">
            <div className="text-center space-y-4">
                <AlertCircle className="w-12 h-12 text-rose-500 mx-auto" />
                <p className="text-gray-700 font-bold">{error}</p>
                <button onClick={() => router.push(backHref)} className="px-6 py-2 bg-indigo-600 text-white rounded-xl font-bold">Back</button>
            </div>
        </div>
    );

    // One-attempt exam already submitted: offer the stored result instead of a dead end.
    if (alreadySubmitted) return (
        <div className="fixed inset-0 bg-gray-50 flex items-center justify-center p-4">
            <div className="bg-white rounded-3xl shadow-xl max-w-sm w-full p-8 text-center space-y-4">
                <div className="w-14 h-14 bg-emerald-100 rounded-2xl flex items-center justify-center mx-auto">
                    <ClipboardCheck className="w-7 h-7 text-emerald-600" />
                </div>
                <h1 className="text-xl font-black text-gray-900">{alreadySubmitted}</h1>
                <p className="text-sm text-gray-500">Only one attempt is allowed. You can open your analysis report any time.</p>
                <div className="flex flex-col gap-3 pt-2">
                    <button
                        type="button"
                        onClick={() => { setLoadingLabel("Loading your result..."); loadMyResult(); }}
                        className="w-full py-3 bg-indigo-600 text-white rounded-xl font-black hover:bg-indigo-700 transition-all shadow-lg shadow-indigo-200"
                    >
                        View your result
                    </button>
                    <button
                        type="button"
                        onClick={() => router.push(backHref)}
                        className="w-full py-3 border border-gray-200 rounded-xl font-bold text-gray-600 hover:bg-gray-50 transition-all"
                    >
                        Back
                    </button>
                </div>
            </div>
        </div>
    );

    // Results Screen: the analysis report (right after submitting, or a stored attempt).
    if (phase === "results" && result) return (
        <ExamReport
            result={result}
            questions={questions}
            examTitle={examTitle || `Assessment #${assessmentId}`}
            timeTakenSec={
                resultSource === "submit" && examDeadlineRef.current !== null
                    ? Math.max(0, Math.min(durationMinutes * 60, durationMinutes * 60 - timeLeft))
                    : null
            }
            answersAvailable={answersAvailable}
            onRefreshRank={refreshRank}
            backLabel={programCode ? "Back to exam hall" : "Back to assessments"}
            onBack={() => router.push(backHref)}
        />
    );

    if (questions.length === 0) return (
        <div className="fixed inset-0 bg-gray-50 flex items-center justify-center">
            <div className="text-center space-y-4 max-w-sm">
                <ListChecks className="w-16 h-16 text-gray-300 mx-auto" />
                <h2 className="text-xl font-bold text-gray-800">No Questions Yet</h2>
                <p className="text-gray-500 text-sm">The admin hasn&apos;t uploaded a question paper for this assessment yet. Please check back later.</p>
                <button onClick={() => router.push(backHref)} className="px-6 py-2 bg-indigo-600 text-white rounded-xl font-bold">Back</button>
            </div>
        </div>
    );

    // Instructions follow the exam's rules.
    const canFullscreenHere = fullscreenAvailable();
    const instructionLines: string[] = [
        `This test has ${questions.length} questions across ${sections.length} section(s).`,
        `Time allowed: ${durationMinutes} minutes. The test auto-submits when time runs out.`,
        "You can submit the test at any time using the Submit button.",
        ...(tester
            ? ["Staff testing access: you can attempt this exam again."]
            : programCode ? ["Only one attempt is allowed."] : []),
        scoringRuleText(settings),
        "Use 'Mark & Next' to flag questions for review. Come back via the Question Palette.",
        "You can change your answer any time before final submission.",
        ...(settings.minSecondsPerQuestion > 0
            ? [`Stay on each question for at least ${settings.minSecondsPerQuestion} seconds before moving to another one.`]
            : []),
        "Do not refresh or close the browser during the exam.",
        settings.cameraProctoring
            ? (settings.fullscreenLockdown && canFullscreenHere
                ? "The exam runs in fullscreen with camera and microphone monitoring. Switching tabs, copying, or exiting fullscreen will be flagged."
                : "Your camera and microphone are monitored during the exam.")
            : "No camera or microphone is needed for this test.",
        ...(settings.fullscreenLockdown && !(settings.cameraProctoring && canFullscreenHere)
            ? [canFullscreenHere
                ? "The exam runs in fullscreen. Switching tabs, copying, or exiting fullscreen will be flagged."
                : "Switching tabs or copying will be flagged."]
            : []),
        ...(settings.showSolutions ? ["Step-by-step solutions are shown after you submit."] : []),
    ];

    // Instructions Screen
    if (phase === "instructions") return (
        <div className="fixed inset-0 bg-gray-50 flex items-center justify-center p-4 overflow-y-auto">
            <div className="bg-white rounded-3xl shadow-xl max-w-lg w-full p-8 space-y-6 my-auto">
                <div className="flex items-center gap-3">
                    <div className="w-12 h-12 bg-indigo-600 rounded-2xl flex items-center justify-center">
                        <ListChecks className="w-6 h-6 text-white" />
                    </div>
                    <div>
                        <h1 className="text-xl font-black text-gray-900">Instructions</h1>
                        <p className="text-sm text-gray-500">{examTitle ? `${examTitle} · ` : ""}Read before starting</p>
                    </div>
                </div>
                <ul className="space-y-3 text-sm text-gray-600">
                    {instructionLines.map((text, i) => (
                        <li key={i} className="flex items-start gap-2">
                            <span className="flex-shrink-0 w-5 h-5 rounded-full bg-indigo-50 text-indigo-600 flex items-center justify-center text-xs font-black mt-0.5">{i + 1}</span>
                            {text}
                        </li>
                    ))}
                </ul>
                {proctorError && (
                    <div className="flex items-start gap-2 p-3 bg-rose-50 border border-rose-200 rounded-xl text-sm text-rose-700">
                        <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" />
                        {proctorError}
                    </div>
                )}
                <div className="flex gap-3 pt-2">
                    <button onClick={() => router.push(backHref)} className="flex-1 py-3 border border-gray-200 rounded-xl font-bold text-gray-600 hover:bg-gray-50 transition-all">Cancel</button>
                    <button
                        onClick={startExam}
                        disabled={starting || !infoLoaded}
                        className="flex-1 py-3 bg-indigo-600 text-white rounded-xl font-black hover:bg-indigo-700 transition-all shadow-lg shadow-indigo-200 disabled:opacity-60"
                    >
                        {!infoLoaded
                            ? "Loading exam rules…"
                            : starting
                                ? (settings.cameraProctoring ? "Requesting access…" : "Starting…")
                                : "Start Exam →"}
                    </button>
                </div>
            </div>
        </div>
    );

    // Main Exam UI
    // Status counts (the question on screen counts as visited); the five buckets add up to the total.
    const statusCounts = countStatuses(questions, statuses, currentIdx);
    const answeredCount = statusCounts["answered"] + statusCounts["answered-marked"];
    const markedCount = statusCounts["marked"] + statusCounts["answered-marked"];
    const isTimeLow = timeLeft < 300;
    const openSubmitConfirm = () => { setPaletteOpen(false); handleSubmit(false); };

    return (
        <div className="fixed inset-0 flex flex-col bg-gray-50 overflow-hidden select-none">
            {/* Camera preview (only when this exam uses camera proctoring). Below lg it sits above the
                two-row action bar so it never covers Save & Next / Mark & Next / Clear. */}
            {settings.cameraProctoring && (
                <div className="fixed bottom-[8.75rem] right-2 z-40 w-24 h-[72px] md:bottom-[5.5rem] lg:bottom-4 lg:right-4 lg:w-32 lg:h-24 rounded-xl overflow-hidden border-2 border-indigo-500 shadow-lg bg-black">
                    <video ref={videoRef} autoPlay muted playsInline className="w-full h-full object-cover" />
                    <div className="absolute top-1 left-1 flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-black/60 text-[9px] font-bold text-white">
                        <Video className="w-2.5 h-2.5 text-rose-400" /> REC
                    </div>
                </div>
            )}

            {/* Violation banner */}
            {violationMessage && (
                <div className="fixed top-4 left-1/2 -translate-x-1/2 z-50 w-max max-w-[calc(100vw-2rem)] flex items-center gap-2 px-4 py-2.5 rounded-xl bg-rose-600 text-white text-xs font-bold shadow-xl">
                    <ShieldAlert className="w-4 h-4 flex-shrink-0" />
                    {violationMessage} ({violations})
                </div>
            )}

            {/* Navigation cooldown notice */}
            {navBlockedMessage && (
                <div className="fixed top-4 left-1/2 -translate-x-1/2 z-50 w-max max-w-[calc(100vw-2rem)] flex items-center gap-2 px-4 py-2.5 rounded-xl bg-gray-900 text-white text-xs font-bold shadow-xl">
                    <Clock className="w-4 h-4 flex-shrink-0" />
                    {navBlockedMessage}
                </div>
            )}

            {/* Header */}
            <header className="bg-white border-b border-gray-100 shadow-sm px-3 sm:px-4 py-2 sm:py-3 flex items-center justify-between gap-2 sm:gap-4 flex-shrink-0">
                <div className="flex items-center gap-2 sm:gap-3 min-w-0">
                    <div className="w-8 h-8 rounded-xl bg-indigo-600 hidden min-[380px]:flex items-center justify-center flex-shrink-0">
                        <span className="text-white font-black text-xs">RK</span>
                    </div>
                    <div className="min-w-0">
                        <p className="text-sm font-black text-gray-900 truncate">{examTitle || `Assessment #${assessmentId}`}</p>
                        <p className="text-xs text-gray-400 hidden sm:block">{questions.length} Questions • {sections.length} Sections</p>
                    </div>
                </div>

                <div className="flex items-center gap-2 sm:gap-3 flex-shrink-0">
                    <div
                        role="timer"
                        title="Time left"
                        className={`flex items-center gap-1.5 sm:gap-2 px-2.5 sm:px-3 py-1.5 rounded-xl border font-black text-sm tabular-nums
                        ${isTimeLow ? "bg-rose-50 border-rose-200 text-rose-600 animate-pulse" : "bg-gray-50 border-gray-200 text-gray-700"}`}>
                        <Clock className="w-4 h-4" />
                        {formatTime(timeLeft)}
                    </div>
                    <button
                        onClick={() => handleSubmit(false)}
                        className="flex items-center gap-1.5 min-h-[40px] px-3 sm:px-4 py-1.5 bg-indigo-600 text-white rounded-xl text-xs font-black hover:bg-indigo-700 transition-all shadow-sm"
                    >
                        <Send className="w-3.5 h-3.5" /> Submit
                    </button>
                </div>
            </header>

            <div className="flex flex-1 min-h-0 overflow-hidden">
                {/* Left Panel — Question */}
                <div className="flex-1 min-w-0 flex flex-col overflow-hidden">
                    {/* Section Tabs (scroll sideways on phones) */}
                    <div className="bg-white border-b border-gray-100 px-3 sm:px-4 py-2 flex gap-2 overflow-x-auto no-scrollbar flex-shrink-0" role="group" aria-label="Sections">
                        {sections.map(sec => (
                            <button
                                key={sec}
                                aria-pressed={currentSection === sec}
                                onClick={() => {
                                    const firstQ = questions.find(q => q.section === sec);
                                    if (firstQ) goTo(questions.indexOf(firstQ));
                                }}
                                className={`flex-shrink-0 min-h-[36px] px-3 py-1 rounded-lg text-xs font-bold whitespace-nowrap transition-all border
                                    ${currentSection === sec ? "bg-indigo-600 text-white border-indigo-600" : "bg-white text-gray-600 border-gray-200 hover:border-indigo-200"}`}
                            >
                                {sec}
                            </button>
                        ))}
                    </div>

                    {/* Question (the status counts live in the palette: side panel on desktop, Palette sheet on phones) */}
                    {currentQ && (
                        <div className={`flex-1 min-h-0 overflow-y-auto p-4 sm:p-6 space-y-6 ${settings.cameraProctoring ? "pb-24 lg:pb-6" : ""}`}>
                            <div>
                                <p className="text-xs font-bold text-gray-400 uppercase tracking-wider mb-1">
                                    Question No. {currentIdx + 1}
                                    <span className="normal-case tracking-normal font-semibold"> of {questions.length}</span>
                                </p>
                                <p className="text-gray-900 font-medium leading-relaxed text-sm sm:text-base whitespace-pre-line break-words">{currentQ.text}</p>
                            </div>

                            {/* Options */}
                            <div className="space-y-3">
                                {[
                                    { key: "A", val: currentQ.optionA },
                                    { key: "B", val: currentQ.optionB },
                                    { key: "C", val: currentQ.optionC },
                                    { key: "D", val: currentQ.optionD },
                                ].map(({ key, val }) => {
                                    const selected = answers[currentQ.id] === key;
                                    return (
                                        <button
                                            key={key}
                                            onClick={() => selectOption(key)}
                                            aria-pressed={selected}
                                            className={`w-full flex items-center gap-3 sm:gap-4 p-3 sm:p-4 min-h-[52px] rounded-2xl border text-left transition-all
                                                ${selected
                                                    ? "bg-indigo-50 border-indigo-400 shadow-sm"
                                                    : "bg-white border-gray-200 hover:border-indigo-300 hover:bg-indigo-50/40"}`}
                                        >
                                            <div className={`w-8 h-8 rounded-xl flex items-center justify-center font-black text-sm flex-shrink-0 transition-all
                                                ${selected ? "bg-indigo-600 text-white" : "bg-gray-100 text-gray-500"}`}>
                                                {key}
                                            </div>
                                            <span className={`min-w-0 break-words text-sm ${selected ? "text-indigo-900 font-semibold" : "text-gray-700"}`}>{val}</span>
                                        </button>
                                    );
                                })}
                            </div>
                        </div>
                    )}

                    {/* Action bar. Phones: Mark & Next / Clear / Palette on top, Prev / Save & Next below.
                        md and up: one row. */}
                    <div className="bg-white border-t border-gray-100 px-3 sm:px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] flex flex-col gap-2 md:flex-row md:items-center md:justify-between md:gap-3 flex-shrink-0">
                        <div className="grid grid-cols-3 gap-2 md:flex">
                            <button
                                onClick={markAndNext}
                                className="flex items-center justify-center gap-1 sm:gap-1.5 min-h-[44px] px-2 sm:px-4 py-2 border border-amber-200 bg-amber-50 text-amber-700 rounded-xl text-xs sm:text-sm font-bold leading-tight text-center hover:bg-amber-100 transition-all"
                            >
                                <Bookmark className="w-3.5 h-3.5 flex-shrink-0 fill-amber-500" /> Mark & Next
                            </button>
                            <button
                                onClick={clearAnswer}
                                className="flex items-center justify-center gap-1 sm:gap-1.5 min-h-[44px] px-2 sm:px-3 py-2 border border-gray-200 rounded-xl text-xs sm:text-sm font-bold text-gray-500 hover:bg-gray-50 transition-all"
                            >
                                <Trash2 className="w-3.5 h-3.5 flex-shrink-0" /> Clear
                            </button>
                            <button
                                type="button"
                                onClick={() => setPaletteOpen(true)}
                                aria-haspopup="dialog"
                                aria-expanded={paletteOpen}
                                aria-label={`Question palette: ${answeredCount} of ${questions.length} answered`}
                                className="lg:hidden flex items-center justify-center gap-1 sm:gap-1.5 min-h-[44px] px-2 sm:px-3 py-2 border border-indigo-200 bg-indigo-50 text-indigo-700 rounded-xl text-xs sm:text-sm font-bold hover:bg-indigo-100 transition-all"
                            >
                                <LayoutGrid className="w-3.5 h-3.5 flex-shrink-0" /> Palette
                                <span className="tabular-nums text-indigo-500">{answeredCount}/{questions.length}</span>
                            </button>
                        </div>
                        <div className="flex gap-2">
                            <button
                                onClick={() => goTo(Math.max(0, currentIdx - 1))}
                                disabled={currentIdx === 0}
                                className="flex items-center justify-center gap-1 sm:gap-1.5 min-h-[44px] px-3 sm:px-4 py-2 border border-gray-200 rounded-xl text-sm font-bold text-gray-600 hover:bg-gray-50 disabled:opacity-40 disabled:cursor-not-allowed transition-all"
                            >
                                <ChevronLeft className="w-4 h-4" /> Prev
                            </button>
                            <button
                                onClick={saveAndNext}
                                className="flex-1 md:flex-none flex items-center justify-center gap-1.5 min-h-[44px] px-4 py-2 bg-emerald-600 text-white rounded-xl text-sm font-black hover:bg-emerald-700 transition-all shadow-sm"
                            >
                                <Save className="w-4 h-4" /> {currentIdx === questions.length - 1 ? "Save" : "Save & Next"}
                            </button>
                        </div>
                    </div>
                </div>

                {/* Right Panel — Navigator (desktop) */}
                <div className="hidden lg:flex flex-col w-72 bg-white border-l border-gray-100 overflow-y-auto">
                    {/* User Info */}
                    <div className="p-4 border-b border-gray-100">
                        <div className="flex items-center gap-3">
                            <div className="w-10 h-10 rounded-xl bg-indigo-600 flex items-center justify-center text-white font-black flex-shrink-0">
                                {user?.firstName?.charAt(0) ?? "U"}
                            </div>
                            <div className="min-w-0">
                                <p className="text-sm font-bold text-gray-900 truncate">{user?.fullName ?? "Student"}</p>
                                <p className="text-xs text-gray-400">Student ID: {user?.id?.slice(-6)}</p>
                            </div>
                        </div>
                        <div className="mt-3 grid grid-cols-2 gap-2">
                            <div className="bg-indigo-50 rounded-xl p-2 text-center">
                                <p className="text-lg font-black text-indigo-600">{answeredCount}</p>
                                <p className="text-xs text-indigo-500 font-bold">Answered</p>
                            </div>
                            <div className="bg-amber-50 rounded-xl p-2 text-center">
                                <p className="text-lg font-black text-amber-600">{markedCount}</p>
                                <p className="text-xs text-amber-500 font-bold">Marked</p>
                            </div>
                        </div>
                    </div>

                    {/* Legend with counts */}
                    <div className="p-4 border-b border-gray-100">
                        <p className="text-xs font-black text-gray-400 uppercase tracking-wider mb-3">Legend</p>
                        <PaletteLegend counts={statusCounts} />
                    </div>

                    {/* Question Palette */}
                    <div className="p-4 flex-1">
                        <p className="text-xs font-black text-gray-400 uppercase tracking-wider mb-3">Question Palette</p>
                        <PaletteGrid
                            questions={questions}
                            statuses={statuses}
                            currentIdx={currentIdx}
                            onJump={idx => { goTo(idx); }}
                        />
                        {/* Room for the camera preview, which sits over the bottom of this panel. */}
                        {settings.cameraProctoring && <div className="h-28" aria-hidden="true" />}
                    </div>
                </div>
            </div>

            {/* Mobile / tablet question palette */}
            {paletteOpen && phase === "exam" && (
                <QuestionPaletteSheet
                    questions={questions}
                    statuses={statuses}
                    currentIdx={currentIdx}
                    counts={statusCounts}
                    onJump={goTo}
                    onSubmit={openSubmitConfirm}
                    onClose={() => setPaletteOpen(false)}
                />
            )}

            {/* Fullscreen Exit Warning */}
            {fullscreenExitCountdown !== null && (
                <div className="fixed inset-0 z-[60] flex items-center justify-center p-4">
                    <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" />
                    <div className="relative bg-white rounded-2xl shadow-2xl max-w-sm w-full p-6 space-y-4 text-center">
                        <div className="w-14 h-14 bg-rose-100 rounded-2xl flex items-center justify-center mx-auto">
                            <ShieldAlert className="w-7 h-7 text-rose-600" />
                        </div>
                        <div>
                            <h3 className="font-black text-gray-900">Fullscreen Exited</h3>
                            <p className="text-sm text-gray-500 mt-1">
                                Return to fullscreen within <span className="font-black text-rose-600">{fullscreenExitCountdown}s</span> or your exam will be auto-submitted.
                            </p>
                        </div>
                        <button onClick={resumeFullscreen} className="w-full py-3 bg-indigo-600 text-white rounded-xl font-black hover:bg-indigo-700 transition-all shadow-lg shadow-indigo-200">
                            Resume Fullscreen
                        </button>
                    </div>
                </div>
            )}

            {/* Session Ended (opened elsewhere) */}
            {sessionEnded && (
                <div className="fixed inset-0 z-[70] flex items-center justify-center p-4">
                    <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" />
                    <div className="relative bg-white rounded-2xl shadow-2xl max-w-sm w-full p-6 space-y-4 text-center">
                        <div className="w-14 h-14 bg-rose-100 rounded-2xl flex items-center justify-center mx-auto">
                            <ShieldAlert className="w-7 h-7 text-rose-600" />
                        </div>
                        <div>
                            <h3 className="font-black text-gray-900">Session Ended</h3>
                            <p className="text-sm text-gray-500 mt-1">
                                This exam was started in another browser tab or device, so this session has been closed.
                            </p>
                        </div>
                        <button onClick={() => router.push(backHref)} className="w-full py-3 bg-indigo-600 text-white rounded-xl font-black hover:bg-indigo-700 transition-all">
                            Back to Assessments
                        </button>
                    </div>
                </div>
            )}

            {/* Confirm Submit Modal */}
            {confirmSubmit && (
                <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
                    <div className="absolute inset-0 bg-black/40 backdrop-blur-sm" onClick={() => setConfirmSubmit(false)} aria-hidden="true" />
                    <div
                        role="dialog"
                        aria-modal="true"
                        aria-labelledby="submit-confirm-title"
                        className="relative bg-white rounded-2xl shadow-2xl max-w-md w-full max-h-[90vh] overflow-y-auto p-5 sm:p-6 space-y-4"
                    >
                        <div className="flex items-center gap-3">
                            <div className="w-12 h-12 flex-shrink-0 bg-amber-100 rounded-2xl flex items-center justify-center">
                                <AlertCircle className="w-6 h-6 text-amber-600" />
                            </div>
                            <div>
                                <h3 id="submit-confirm-title" className="font-black text-gray-900">Submit Exam?</h3>
                                <p className="text-xs text-gray-500">This action cannot be undone.</p>
                            </div>
                        </div>

                        {/* Exam summary, like a standard exam portal */}
                        <div className="rounded-xl border border-gray-100 overflow-hidden">
                            <table className="w-full text-sm">
                                <caption className="sr-only">Exam summary before submitting</caption>
                                <tbody>
                                    {STATUS_META.map(m => (
                                        <tr key={m.key} className="border-b border-gray-100 last:border-b-0">
                                            <th scope="row" className="py-2.5 pl-3 pr-2 text-left font-semibold text-gray-700">
                                                <span className="flex items-center gap-2">
                                                    <span aria-hidden="true" className={`h-4 w-4 flex-shrink-0 rounded ${m.swatch}`} />
                                                    {m.label}
                                                </span>
                                            </th>
                                            <td className="py-2.5 pl-2 pr-3 text-right font-black tabular-nums text-gray-900">{statusCounts[m.key]}</td>
                                        </tr>
                                    ))}
                                    <tr className="bg-gray-50">
                                        <th scope="row" className="py-2.5 pl-3 pr-2 text-left font-black text-gray-900">Total questions</th>
                                        <td className="py-2.5 pl-2 pr-3 text-right font-black tabular-nums text-gray-900">{questions.length}</td>
                                    </tr>
                                </tbody>
                            </table>
                        </div>
                        <p className="text-xs text-gray-500">
                            {answeredCount} of {questions.length} questions will be evaluated
                            {statusCounts["answered-marked"] > 0 ? " (answered & marked questions included)" : ""}.
                            {" "}Time left: <span className="font-bold tabular-nums text-gray-700">{formatTime(timeLeft)}</span>
                        </p>

                        <div className="flex gap-3">
                            <button onClick={() => setConfirmSubmit(false)} className="flex-1 min-h-[44px] py-2.5 border border-gray-200 rounded-xl font-bold text-gray-600 hover:bg-gray-50 transition-all">Cancel</button>
                            <button onClick={() => handleSubmit(true)} className="flex-1 min-h-[44px] py-2.5 bg-indigo-600 text-white rounded-xl font-black hover:bg-indigo-700 transition-all">
                                Submit
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Submitting overlay */}
            {phase === "submitting" && (
                <div className="fixed inset-0 z-50 bg-white/80 backdrop-blur-md flex items-center justify-center">
                    <div className="text-center space-y-4">
                        <div className="w-14 h-14 border-4 border-indigo-600 border-t-transparent rounded-full animate-spin mx-auto" />
                        <p className="text-gray-700 font-black">Submitting your answers...</p>
                    </div>
                </div>
            )}
        </div>
    );
}

// ---------------------------------------------------------------------------------------------
// Analysis report: shown right after submitting and for a stored attempt (my-result).
// ---------------------------------------------------------------------------------------------

type ReviewFilter = "all" | "correct" | "wrong" | "unanswered";

interface ExamReportProps {
    result: ExamSubmitResponse;
    questions: ExamQuestion[];
    examTitle: string;
    /** Seconds from exam start to submit; null when unknown (stored attempts). */
    timeTakenSec: number | null;
    /** false for old attempts without stored answers: no section table / question review. */
    answersAvailable: boolean;
    /** Refetches my-result and returns only its rank analysis (null when unavailable). */
    onRefreshRank: () => Promise<RankAnalysis | null>;
    backLabel: string;
    onBack: () => void;
}

/** Percentage with one decimal; 0 when the denominator is 0. */
function pct(n: number, d: number): number {
    return d > 0 ? Math.round((n / d) * 1000) / 10 : 0;
}

function deriveSections(results: QuestionResult[], questions: ExamQuestion[], scoring: Scoring): SectionResult[] {
    const byId = new Map(results.map(r => [r.questionId, r]));
    const list = questions.length > 0
        ? questions.map(q => ({ id: q.id, section: q.section }))
        : results.map(r => ({ id: r.questionId, section: r.section || "General" }));
    const order: string[] = [];
    const map = new Map<string, SectionResult>();
    for (const item of list) {
        const r = byId.get(item.id);
        const section = r?.section || item.section || "General";
        let row = map.get(section);
        if (!row) {
            row = { section, total: 0, correct: 0, wrong: 0, unanswered: 0, score: 0 };
            map.set(section, row);
            order.push(section);
        }
        row.total += 1;
        if (!r || !r.userAnswer) row.unanswered += 1;
        else if (r.isCorrect) { row.correct += 1; row.score += scoring.marksPerCorrect; }
        else { row.wrong += 1; row.score -= scoring.negativeMarksPerWrong; }
    }
    // Marks have at most 2 decimals; drop float noise from adding fractions (0.25 + 0.5 + …).
    return order.map(s => {
        const row = map.get(s)!;
        return { ...row, score: Math.round(row.score * 100) / 100 };
    });
}

function ExamReport({ result, questions, examTitle, timeTakenSec, answersAvailable, onRefreshRank, backLabel, onBack }: ExamReportProps) {
    const [filter, setFilter] = useState<ReviewFilter>("all");
    const rankAnalysis = normalizeRankAnalysis(result.rankAnalysis);

    const results = Array.isArray(result.results) ? result.results : [];
    const byId = new Map(results.map(r => [r.questionId, r]));
    const total = result.totalQuestions || questions.length;
    const correct = result.rightAnswers ?? 0;
    const wrong = result.wrongAnswers ?? 0;
    const unanswered = typeof result.unanswered === "number" ? result.unanswered : Math.max(0, total - correct - wrong);
    const attempted = correct + wrong;
    const accuracy = attempted > 0 ? `${pct(correct, attempted)}%` : "—";
    // v4 scoring comes with the result; older backends send none (then +10 per correct, no negatives).
    const scoring = normalizeScoring(result);
    const { marksPerCorrect, negativeMarksPerWrong } = scoring;
    const rawScore = Number(result.score);
    const score = Number.isFinite(rawScore) ? rawScore : correct * marksPerCorrect - wrong * negativeMarksPerWrong;
    const maxScore = typeof result.maxScore === "number" && Number.isFinite(result.maxScore) && result.maxScore > 0
        ? result.maxScore
        : total * marksPerCorrect;
    // Score-based (equals the old correct/total for +10 / 0 exams); negative with enough wrong answers.
    const percentValue = pct(score, maxScore);
    const percentLabel = typeof result.percentage === "string" && result.percentage.trim()
        ? result.percentage.trim().replace(/^-/, "\u2212")
        : `${formatMarks(percentValue)}%`;
    const breakdown: { key: string; text: string; value: string; color: string }[] = [
        {
            key: "correct",
            text: `${correct} correct × +${formatMarks(marksPerCorrect)}`,
            value: formatSignedMarks(correct * marksPerCorrect),
            color: "bg-emerald-50 text-emerald-700",
        },
        {
            key: "wrong",
            text: negativeMarksPerWrong > 0
                ? `${wrong} wrong × \u2212${formatMarks(negativeMarksPerWrong)}`
                : `${wrong} wrong × 0`,
            value: formatSignedMarks(-wrong * negativeMarksPerWrong),
            color: "bg-rose-50 text-rose-700",
        },
        { key: "unanswered", text: `${unanswered} unanswered × 0`, value: "0", color: "bg-gray-100 text-gray-600" },
    ];
    const keyHidden = result.showSolutions === false || (results.length > 0 && results.some(r => !r.correctAnswer));

    let submittedLabel: string | null = null;
    if (result.submittedAt) {
        const d = new Date(result.submittedAt);
        if (!Number.isNaN(d.getTime())) submittedLabel = d.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
    }

    const sectionRows = Array.isArray(result.sections) && result.sections.length > 0
        ? result.sections
        : deriveSections(results, questions, scoring);
    let strongest: string | null = null;
    let weakest: string | null = null;
    if (answersAvailable && sectionRows.length >= 2) {
        const scored = sectionRows.filter(s => s.total > 0).map(s => ({ s: s.section, p: pct(s.correct, s.total) }));
        if (scored.length >= 2) {
            const max = Math.max(...scored.map(x => x.p));
            const min = Math.min(...scored.map(x => x.p));
            if (max !== min) {
                strongest = scored.find(x => x.p === max)!.s;
                weakest = scored.find(x => x.p === min)!.s;
            }
        }
    }

    const items = questions.flatMap((q, i) => {
        const r = byId.get(q.id);
        if (!r) return [];
        const status: Exclude<ReviewFilter, "all"> = !r.userAnswer ? "unanswered" : r.isCorrect ? "correct" : "wrong";
        return [{ q, r, number: i + 1, status }];
    });
    const counts = {
        all: items.length,
        correct: items.filter(x => x.status === "correct").length,
        wrong: items.filter(x => x.status === "wrong").length,
        unanswered: items.filter(x => x.status === "unanswered").length,
    };
    const shown = filter === "all" ? items : items.filter(x => x.status === filter);

    const stats: { label: string; value: string | number; color: string }[] = [
        { label: "Correct", value: correct, color: "text-emerald-700 bg-emerald-50" },
        { label: "Wrong", value: wrong, color: "text-rose-700 bg-rose-50" },
        { label: "Unanswered", value: unanswered, color: "text-gray-700 bg-gray-100" },
        { label: "Accuracy", value: accuracy, color: "text-indigo-700 bg-indigo-50" },
        ...(timeTakenSec !== null ? [{ label: "Time taken", value: formatTime(timeTakenSec), color: "text-amber-700 bg-amber-50" }] : []),
    ];

    const cardClass = "bg-white rounded-3xl shadow-xl p-6 sm:p-8 print:shadow-none print:border print:border-gray-200 print:rounded-xl";

    return (
        <div className="fixed inset-0 z-50 w-full overflow-y-auto bg-gray-50 p-4 sm:p-6 [print-color-adjust:exact] [-webkit-print-color-adjust:exact] print:static print:inset-auto print:z-auto print:overflow-visible print:bg-white print:p-0">
            <div className="mx-auto w-full max-w-4xl space-y-6">
                {/* Summary */}
                <section aria-labelledby="report-title" className={`${cardClass} border-t-8 border-indigo-600 print:break-inside-avoid`}>
                    <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                        <div className="min-w-0">
                            <p className="text-xs font-black uppercase tracking-[0.24em] text-indigo-600">Analysis report</p>
                            <h1 id="report-title" className="mt-1 text-2xl sm:text-3xl font-black tracking-tight text-gray-950">{examTitle}</h1>
                            {submittedLabel && <p className="mt-1 text-sm text-gray-500">Submitted on {submittedLabel}</p>}
                        </div>
                        <div className="flex flex-wrap gap-2 print:hidden">
                            <button
                                type="button"
                                onClick={() => window.print()}
                                className="inline-flex items-center gap-1.5 rounded-2xl border border-gray-200 bg-white px-4 py-2 text-sm font-semibold text-gray-700 shadow-sm hover:bg-gray-50 transition-all"
                            >
                                <Printer className="w-4 h-4" /> Print / Save as PDF
                            </button>
                            <button
                                type="button"
                                onClick={onBack}
                                className="inline-flex items-center gap-1.5 rounded-2xl bg-indigo-600 px-4 py-2 text-sm font-black text-white shadow-sm hover:bg-indigo-700 transition-all"
                            >
                                <ChevronLeft className="w-4 h-4" /> {backLabel}
                            </button>
                        </div>
                    </div>

                    <div className="mt-6 flex items-center gap-5">
                        <div className={`w-20 h-20 flex-shrink-0 rounded-full flex items-center justify-center ${percentValue >= 50 ? "bg-emerald-100" : "bg-rose-100"}`}>
                            <Trophy className={`w-10 h-10 ${percentValue >= 50 ? "text-emerald-600" : "text-rose-500"}`} />
                        </div>
                        <div>
                            <p className="text-4xl font-black text-gray-950 tabular-nums">
                                {formatMarks(score)}
                                <span className="text-lg font-bold text-gray-400"> / {formatMarks(maxScore)} marks</span>
                            </p>
                            <p className="mt-1 text-sm font-semibold text-gray-600">
                                {percentLabel} · {correct} of {total} correct
                            </p>
                        </div>
                    </div>

                    {/* How the score adds up: correct × +marks, wrong × −marks, unanswered 0. */}
                    <ul aria-label="How your score adds up" className="mt-4 flex flex-wrap gap-2">
                        {breakdown.map(b => (
                            <li key={b.key} className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold tabular-nums ${b.color}`}>
                                <span>{b.text}</span>
                                <span aria-hidden="true">=</span>
                                <span className="font-black">{b.value}</span>
                            </li>
                        ))}
                    </ul>

                    <div className={`mt-6 grid grid-cols-2 gap-3 ${stats.length === 5 ? "sm:grid-cols-5" : "sm:grid-cols-4"}`}>
                        {stats.map(s => (
                            <div key={s.label} className={`rounded-2xl p-4 text-center ${s.color}`}>
                                <p className="text-2xl font-black tabular-nums">{s.value}</p>
                                <p className="mt-1 text-xs font-bold uppercase tracking-widest opacity-80">{s.label}</p>
                            </div>
                        ))}
                    </div>
                </section>

                {/* Rank analysis (hidden when the backend sends none) */}
                {rankAnalysis && (
                    <RankAnalysisCard initial={rankAnalysis} onRefresh={onRefreshRank} cardClass={cardClass} />
                )}

                {!answersAvailable && (
                    <section className={`${cardClass} flex items-start gap-3`}>
                        <AlertCircle className="mt-0.5 w-5 h-5 flex-shrink-0 text-amber-500" />
                        <p className="text-sm text-gray-600">
                            This attempt was submitted before answers were saved, so the section-wise and
                            question-by-question review isn&apos;t available. Your score above is final.
                        </p>
                    </section>
                )}

                {/* Section-wise */}
                {answersAvailable && sectionRows.length > 0 && (
                    <section aria-labelledby="report-sections" className={`${cardClass} print:break-inside-avoid`}>
                        <div className="flex items-center gap-3 mb-5">
                            <div className="w-11 h-11 bg-indigo-50 rounded-2xl flex items-center justify-center">
                                <Target className="w-5 h-5 text-indigo-600" />
                            </div>
                            <h2 id="report-sections" className="text-xl font-black text-gray-950">Section-wise performance</h2>
                        </div>
                        <div className="overflow-x-auto">
                            <table className="w-full min-w-[560px] text-sm">
                                <thead>
                                    <tr className="border-b border-gray-100 text-left text-xs font-black uppercase tracking-wider text-gray-500">
                                        <th scope="col" className="py-2 pr-3">Section</th>
                                        <th scope="col" className="py-2 px-2 text-right">Questions</th>
                                        <th scope="col" className="py-2 px-2 text-right">Correct</th>
                                        <th scope="col" className="py-2 px-2 text-right">Wrong</th>
                                        <th scope="col" className="py-2 px-2 text-right">Unanswered</th>
                                        <th scope="col" className="py-2 px-2 text-right">Score</th>
                                        <th scope="col" className="py-2 pl-3">%</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {sectionRows.map(s => {
                                        const p = pct(s.correct, s.total);
                                        const isStrong = s.section === strongest;
                                        const isWeak = s.section === weakest;
                                        return (
                                            <tr key={s.section} className={`border-b border-gray-50 ${isStrong ? "bg-emerald-50/60" : isWeak ? "bg-rose-50/60" : ""}`}>
                                                <th scope="row" className="py-3 pr-3 text-left font-bold text-gray-900">
                                                    <span>{s.section}</span>
                                                    {isStrong && (
                                                        <span className="ml-2 inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-bold text-emerald-700">
                                                            <TrendingUp className="w-3 h-3" /> Strongest
                                                        </span>
                                                    )}
                                                    {isWeak && (
                                                        <span className="ml-2 inline-flex items-center gap-1 rounded-full bg-rose-100 px-2 py-0.5 text-xs font-bold text-rose-700">
                                                            <TrendingDown className="w-3 h-3" /> Needs practice
                                                        </span>
                                                    )}
                                                </th>
                                                <td className="py-3 px-2 text-right tabular-nums text-gray-700">{s.total}</td>
                                                <td className="py-3 px-2 text-right tabular-nums font-semibold text-emerald-700">{s.correct}</td>
                                                <td className="py-3 px-2 text-right tabular-nums font-semibold text-rose-700">{s.wrong}</td>
                                                <td className="py-3 px-2 text-right tabular-nums text-gray-500">{s.unanswered}</td>
                                                <td className="py-3 px-2 text-right tabular-nums font-bold text-gray-900">{formatMarks(s.score)}</td>
                                                <td className="py-3 pl-3">
                                                    <div className="flex items-center gap-2">
                                                        <div className="h-2 w-24 overflow-hidden rounded-full bg-gray-100" aria-hidden="true">
                                                            <div
                                                                className={`h-2 rounded-full ${p >= 70 ? "bg-emerald-500" : p >= 40 ? "bg-amber-500" : "bg-rose-500"}`}
                                                                style={{ width: `${Math.min(100, p)}%` }}
                                                            />
                                                        </div>
                                                        <span className="tabular-nums text-xs font-bold text-gray-700">{p}%</span>
                                                    </div>
                                                </td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>
                    </section>
                )}

                {/* Question review */}
                {answersAvailable && items.length > 0 && (
                    <section aria-labelledby="report-review" className={cardClass}>
                        <div className="flex items-center gap-3 mb-5">
                            <div className="w-11 h-11 bg-indigo-50 rounded-2xl flex items-center justify-center">
                                <ListChecks className="w-5 h-5 text-indigo-600" />
                            </div>
                            <div>
                                <h2 id="report-review" className="text-xl font-black text-gray-950">Question review</h2>
                                <p className="text-sm text-gray-500">
                                    {keyHidden
                                        ? "Your answers, marked right or wrong. The answer key is not shown for this exam."
                                        : "Your answers next to the correct ones, with step-by-step solutions where available."}
                                </p>
                            </div>
                        </div>

                        <div role="group" aria-label="Filter questions" className="mb-5 flex flex-wrap gap-2 print:hidden">
                            {([
                                { key: "all", label: "All" },
                                { key: "correct", label: "Correct" },
                                { key: "wrong", label: "Wrong" },
                                { key: "unanswered", label: "Unanswered" },
                            ] as { key: ReviewFilter; label: string }[]).map(chip => (
                                <button
                                    key={chip.key}
                                    type="button"
                                    aria-pressed={filter === chip.key}
                                    onClick={() => setFilter(chip.key)}
                                    className={`rounded-full border px-3 py-1.5 text-xs font-bold transition-all ${
                                        filter === chip.key
                                            ? "border-indigo-600 bg-indigo-600 text-white"
                                            : "border-gray-200 bg-white text-gray-600 hover:border-indigo-300"
                                    }`}
                                >
                                    {chip.label} ({counts[chip.key]})
                                </button>
                            ))}
                        </div>

                        {shown.length === 0 ? (
                            <p className="rounded-2xl border border-dashed border-gray-200 py-10 text-center text-sm text-gray-500">
                                No questions in this filter.
                            </p>
                        ) : (
                            <div className="space-y-5">
                                {shown.map(({ q, r, number, status }) => {
                                    // When the answer key is hidden (correctAnswer null) only the student's own
                                    // answer is marked, right or wrong.
                                    const correctKey = typeof r.correctAnswer === "string" && r.correctAnswer.trim()
                                        ? r.correctAnswer.trim().toUpperCase()
                                        : null;
                                    const userKey = r.userAnswer?.trim().toUpperCase() ?? null;
                                    return (
                                        <article key={q.id} className="rounded-2xl border border-gray-200 bg-gray-50/50 p-5 print:break-inside-avoid">
                                            <div className="flex flex-wrap items-center gap-2">
                                                <span className={`inline-flex h-8 min-w-8 items-center justify-center rounded-full px-2 text-sm font-black ${
                                                    status === "correct" ? "bg-emerald-100 text-emerald-700" : status === "wrong" ? "bg-rose-100 text-rose-700" : "bg-gray-200 text-gray-600"
                                                }`}>
                                                    Q{number}
                                                </span>
                                                <span className="rounded-lg border border-indigo-100 bg-indigo-50 px-2 py-0.5 text-xs font-bold text-indigo-700">
                                                    {r.section || q.section}
                                                </span>
                                                <span className={`rounded-lg px-2 py-0.5 text-xs font-bold ${
                                                    status === "correct" ? "bg-emerald-50 text-emerald-700" : status === "wrong" ? "bg-rose-50 text-rose-700" : "bg-gray-100 text-gray-600"
                                                }`}>
                                                    {status === "correct" ? "Correct" : status === "wrong" ? "Wrong" : "Not answered"}
                                                </span>
                                            </div>
                                            <p className="mt-3 whitespace-pre-line font-semibold text-gray-900">{q.text}</p>

                                            <div className="mt-4 grid sm:grid-cols-2 gap-3">
                                                {[
                                                    { key: "A", val: q.optionA },
                                                    { key: "B", val: q.optionB },
                                                    { key: "C", val: q.optionC },
                                                    { key: "D", val: q.optionD },
                                                ].map(opt => {
                                                    const isUserAns = userKey === opt.key;
                                                    const isCorrectAns = correctKey !== null ? correctKey === opt.key : isUserAns && r.isCorrect;
                                                    let containerStyle = "border-gray-200 bg-white";
                                                    let icon = null;
                                                    if (isCorrectAns) {
                                                        containerStyle = "border-emerald-500 bg-emerald-50 shadow-sm ring-1 ring-emerald-500";
                                                        icon = <CheckCircle2 className="w-5 h-5 flex-shrink-0 text-emerald-600" aria-label={isUserAns ? "Your answer, correct" : "Correct answer"} />;
                                                    } else if (isUserAns) {
                                                        containerStyle = "border-rose-400 bg-rose-50";
                                                        icon = <X className="w-5 h-5 flex-shrink-0 text-rose-500" aria-label="Your answer, wrong" />;
                                                    }
                                                    return (
                                                        <div key={opt.key} className={`flex items-center justify-between gap-3 p-4 rounded-xl border ${containerStyle}`}>
                                                            <div className="flex items-center gap-3">
                                                                <span className="font-bold text-sm text-gray-500 w-5">{opt.key}.</span>
                                                                <span className={isCorrectAns ? "font-semibold text-emerald-900" : isUserAns ? "font-medium text-rose-900" : "text-gray-700"}>{opt.val}</span>
                                                            </div>
                                                            <div className="flex items-center gap-2">
                                                                {isUserAns && <span className="text-xs font-bold text-gray-500">Your answer</span>}
                                                                {icon}
                                                            </div>
                                                        </div>
                                                    );
                                                })}
                                            </div>

                                            {r.solution && (
                                                <div className="mt-4 rounded-2xl border border-amber-200 bg-amber-50 p-4">
                                                    <p className="flex items-center gap-1.5 text-sm font-black text-amber-800">
                                                        <Lightbulb className="w-4 h-4" /> Solution
                                                    </p>
                                                    <p className="mt-2 whitespace-pre-line text-sm leading-relaxed text-gray-800">{r.solution}</p>
                                                </div>
                                            )}
                                        </article>
                                    );
                                })}
                            </div>
                        )}
                    </section>
                )}

                <div className="flex justify-center pb-6 print:hidden">
                    <button
                        type="button"
                        onClick={onBack}
                        className="inline-flex items-center gap-1.5 rounded-2xl border-2 border-gray-200 px-6 py-3 font-bold text-gray-600 hover:bg-gray-50 hover:border-gray-300 transition-all"
                    >
                        <ChevronLeft className="w-4 h-4" /> {backLabel}
                    </button>
                </div>
            </div>
        </div>
    );
}
