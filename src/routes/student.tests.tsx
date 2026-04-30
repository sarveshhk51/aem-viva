import { createFileRoute } from "@tanstack/react-router";
import { motion, AnimatePresence } from "framer-motion";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import {
  evaluateAttemptQuestionFn,
  analyzeSnapshotFn,
} from "@/server/ai.functions";
import {
  Proctor,
  PHONE_STRIKE_LIMIT,
  MULTI_PERSON_STRIKE_LIMIT,
  type ProctorEvent,
} from "@/lib/proctor";
import {
  DEFAULT_PROCTOR_CONFIG,
  type ProctorConfig,
} from "@/lib/proctor-config";

export const Route = createFileRoute("/student/tests")({
  component: TestPage,
});

interface PublishedTest {
  id: string;
  classroom_id: string;
  classroom_name: string;
  title: string;
  description: string | null;
  duration_minutes: number;
  questions_per_student: number;
  pool_size: number;
}

interface AttemptQuestion {
  id: string;
  order_index: number;
  question_id: string;
  prompt: string;
  topic: string | null;
  transcript: string | null;
  ai_score: number | null;
  ai_feedback: string | null;
}

interface ActiveAttempt {
  id: string;
  test_id: string;
  status: "in_progress" | "paused" | "submitted" | "locked";
  ends_at: string;
  duration_minutes: number;
  title: string;
  questions: AttemptQuestion[];
  proctorConfig: ProctorConfig;
}

type ViolationType = "tab_switch" | "blur" | "fullscreen_exit" | "other";

// ------------ Web Speech wrapper ------------
type WebkitWindow = typeof window & {
  webkitSpeechRecognition?: new () => SpeechRecognitionLike;
  SpeechRecognition?: new () => SpeechRecognitionLike;
};
interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((e: { resultIndex: number; results: ArrayLike<{ 0: { transcript: string }; isFinal: boolean; length: number }> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}
function getSpeechRecognition(): SpeechRecognitionLike | null {
  const w = window as WebkitWindow;
  const Ctor = w.SpeechRecognition ?? w.webkitSpeechRecognition;
  if (!Ctor) return null;
  const inst = new Ctor();
  inst.continuous = true;
  inst.interimResults = true;
  inst.lang = "en-IN";
  return inst;
}

function TestPage() {
  const { user } = useAuth();
  const [tests, setTests] = useState<PublishedTest[]>([]);
  const [loading, setLoading] = useState(true);

  // Queue state
  const [queueTest, setQueueTest] = useState<PublishedTest | null>(null);
  const [myPos, setMyPos] = useState<number | null>(null);
  const [aheadOfMe, setAheadOfMe] = useState<number>(0);
  const [activeStudentName, setActiveStudentName] = useState<string | null>(null);

  // Approval / pre-test countdown state
  const [approvedAttemptId, setApprovedAttemptId] = useState<string | null>(null);
  const [countdownActive, setCountdownActive] = useState(false);
  const [countdownSec, setCountdownSec] = useState(30);
  const [permState, setPermState] = useState<"idle" | "checking" | "granted" | "denied">("idle");
  const [permError, setPermError] = useState<string | null>(null);

  // Attempt state
  const [starting, setStarting] = useState(false);
  const [attempt, setAttempt] = useState<ActiveAttempt | null>(null);
  const [idx, setIdx] = useState(0);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [submitted, setSubmitted] = useState(false);
  const [score, setScore] = useState<number | null>(null);
  const [paused, setPaused] = useState(false);
  const [locked, setLocked] = useState(false);

  // Voice state
  const [listening, setListening] = useState(false);
  const [liveTranscript, setLiveTranscript] = useState("");
  const [evaluating, setEvaluating] = useState(false);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const finalRef = useRef<string>("");

  // Webcam
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const proctorRef = useRef<Proctor | null>(null);

  // Proctor visible state
  const [phoneStrikes, setPhoneStrikes] = useState(0);
  const [multiStrikes, setMultiStrikes] = useState(0);
  const [proctorAlert, setProctorAlert] = useState<string | null>(null);
  const [connState, setConnState] = useState<"online" | "offline" | "reconnecting">("online");

  const attemptRef = useRef<ActiveAttempt | null>(null);
  const submittedRef = useRef(false);

  // ----- Load published tests -----
  const reloadTests = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    const { data: enr } = await supabase
      .from("enrollments")
      .select("classroom_id")
      .eq("student_id", user.id);
    const ids = (enr ?? []).map((e) => e.classroom_id);
    if (ids.length === 0) {
      setTests([]);
      setLoading(false);
      return;
    }
    const { data: cls } = await supabase
      .from("classrooms")
      .select("id,name")
      .in("id", ids);
    const nameMap = new Map<string, string>();
    (cls ?? []).forEach((c) => nameMap.set(c.id, c.name));

    const { data: t } = await supabase
      .from("tests")
      .select(
        "id,classroom_id,title,description,duration_minutes,questions_per_student,pool_question_ids,status"
      )
      .in("classroom_id", ids)
      .eq("status", "published")
      .order("created_at", { ascending: false });

    setTests(
      (t ?? []).map((row) => ({
        id: row.id,
        classroom_id: row.classroom_id,
        classroom_name: nameMap.get(row.classroom_id) ?? "Classroom",
        title: row.title,
        description: row.description,
        duration_minutes: row.duration_minutes,
        questions_per_student: row.questions_per_student,
        pool_size: (row.pool_question_ids ?? []).length,
      }))
    );
    setLoading(false);
  }, [user]);

  useEffect(() => {
    void reloadTests();
  }, [reloadTests]);

  useEffect(() => {
    const channel = supabase
      .channel("student-tests")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "tests" },
        () => void reloadTests()
      )
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [reloadTests]);

  useEffect(() => {
    attemptRef.current = attempt;
  }, [attempt]);
  useEffect(() => {
    submittedRef.current = submitted;
  }, [submitted]);

  // ----- Start request subscription (faculty approval flow) -----
  const refreshQueue = useCallback(
    async (testId: string) => {
      if (!user) return;
      const { data: req } = await supabase
        .from("start_requests")
        .select("id,status,attempt_id")
        .eq("test_id", testId)
        .eq("student_id", user.id)
        .order("requested_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (!req) {
        setMyPos(null);
        setAheadOfMe(0);
        setActiveStudentName(null);
        return;
      }

      if (req.status === "approved" && req.attempt_id && queueTest) {
        // Do NOT auto-start. Surface "Start Test" button; student must click.
        setApprovedAttemptId(req.attempt_id);
        setMyPos(null);
        setAheadOfMe(0);
        setActiveStudentName(null);
        return;
      }
      if (req.status === "rejected") {
        toast.error("Faculty rejected your start request.");
        setQueueTest(null);
        return;
      }
      if (req.status === "cancelled" || req.status === "expired") {
        setQueueTest(null);
        return;
      }

      // pending — count other pending requests ahead
      const { data: pendingRows } = await supabase
        .from("start_requests")
        .select("id,requested_at")
        .eq("test_id", testId)
        .eq("status", "pending")
        .order("requested_at", { ascending: true });
      const rows = pendingRows ?? [];
      const myIdx = rows.findIndex((r) => r.id === req.id);
      setMyPos(myIdx >= 0 ? myIdx + 1 : null);
      setAheadOfMe(myIdx > 0 ? myIdx : 0);
      setActiveStudentName(null);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [user, queueTest]
  );

  useEffect(() => {
    if (!queueTest) return;
    void refreshQueue(queueTest.id);
    const ch = supabase
      .channel(`start-requests-${queueTest.id}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "start_requests", filter: `test_id=eq.${queueTest.id}` },
        () => void refreshQueue(queueTest.id)
      )
      .subscribe();
    return () => {
      void supabase.removeChannel(ch);
    };
  }, [queueTest, refreshQueue]);

  // ----- Timer -----
  useEffect(() => {
    if (!attempt || submitted || locked) return;
    const tick = () => {
      const ms = new Date(attempt.ends_at).getTime() - Date.now();
      const s = Math.max(0, Math.floor(ms / 1000));
      setSecondsLeft(s);
      if (s <= 0) void submitAttempt(true);
    };
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt, submitted, locked]);

  // ----- Anti-cheat (tab/blur/fullscreen) -----
  useEffect(() => {
    if (!attempt || submitted || locked) return;
    const logViolation = async (type: ViolationType) => {
      const a = attemptRef.current;
      if (!a) return;
      await supabase
        .from("violations")
        .insert({ attempt_id: a.id, type, details: { at: Date.now() } });
    };
    const triggerPause = async (type: ViolationType) => {
      const a = attemptRef.current;
      if (!a || submittedRef.current) return;
      await logViolation(type);
      setPaused(true);
      const { error } = await supabase.rpc("request_resume", {
        _attempt_id: a.id,
        _reason: `Auto: ${type}`,
      });
      if (error) toast.error(error.message);
    };
    const onVis = () => {
      if (document.hidden) void triggerPause("tab_switch");
    };
    const onBlur = () => void triggerPause("blur");
    const onFs = () => {
      if (!document.fullscreenElement) void triggerPause("fullscreen_exit");
    };
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("blur", onBlur);
    document.addEventListener("fullscreenchange", onFs);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("blur", onBlur);
      document.removeEventListener("fullscreenchange", onFs);
    };
  }, [attempt, submitted, locked]);

  // ----- Realtime: faculty resume / lock -----
  useEffect(() => {
    if (!attempt) return;
    const channel = supabase
      .channel(`attempt-${attempt.id}`)
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "attempts", filter: `id=eq.${attempt.id}` },
        (payload) => {
          const newRow = payload.new as { status: ActiveAttempt["status"] };
          if (newRow.status === "in_progress") {
            setPaused(false);
            toast.success("Resume approved by faculty.");
          } else if (newRow.status === "locked") {
            setLocked(true);
            setPaused(false);
            toast.error("Faculty denied resume — attempt locked.");
          }
        }
      )
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [attempt]);

  // ----- Webcam + Mic start + proctor + periodic snapshot -----
  useEffect(() => {
    if (!attempt || submitted || locked) return;
    let cancelled = false;
    let snapTimer: ReturnType<typeof setInterval> | null = null;

    (async () => {
      try {
        // Request BOTH camera and mic — both are mandatory for viva.
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { width: 320, height: 240 },
          audio: true,
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          videoRef.current.muted = true; // prevent echo
          await videoRef.current.play().catch(() => undefined);
        }

        // Start in-browser proctor with the test's configured sampling.
        if (videoRef.current) {
          const proctor = new Proctor({
            attemptId: attempt.id,
            video: videoRef.current,
            config: attempt.proctorConfig,
            onConnectionChange: (s) => setConnState(s),
            onEvent: (e: ProctorEvent) => {
              if (e.kind === "phone") setPhoneStrikes(e.count);
              else setMultiStrikes(e.count);
              if (!e.autoSubmit) {
                setProctorAlert(
                  e.kind === "phone"
                    ? `Phone detected (${e.count}/${PHONE_STRIKE_LIMIT + 1})`
                    : `Multiple people detected (${e.count}/${MULTI_PERSON_STRIKE_LIMIT + 1})`,
                );
                setTimeout(() => setProctorAlert(null), 3500);
              }
            },
            onAutoSubmit: (reason) => {
              toast.error(`Auto-submitted: ${reason}`);
              submittedRef.current = true;
              setSubmitted(true);
              setScore(0);
            },
          });
          proctorRef.current = proctor;
          void proctor.start();
        }

        // Server-side snapshot backup every 30s (faculty live-view feed).
        snapTimer = setInterval(() => void captureAndUpload(), 30000);
        setTimeout(() => void captureAndUpload(), 6000);
      } catch (err) {
        const e = err as DOMException;
        const msg =
          e?.name === "NotAllowedError"
            ? "Camera and microphone access are required to take this viva."
            : "Failed to access camera/microphone. Please check device permissions.";
        toast.error(msg);
        // Block the attempt — bring student back to lobby.
        setAttempt(null);
      }
    })();

    return () => {
      cancelled = true;
      if (snapTimer) clearInterval(snapTimer);
      proctorRef.current?.stop();
      proctorRef.current = null;
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt, submitted, locked]);

  const captureAndUpload = async () => {
    const a = attemptRef.current;
    if (!a || !user || !videoRef.current || !canvasRef.current) return;
    const v = videoRef.current;
    const c = canvasRef.current;
    if (v.videoWidth === 0) return;
    c.width = 320;
    c.height = 240;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(v, 0, 0, 320, 240);
    const dataUrl = c.toDataURL("image/jpeg", 0.6);
    const blob = await (await fetch(dataUrl)).blob();
    const path = `${user.id}/${a.id}/${Date.now()}.jpg`;

    // Retry upload with exponential backoff so a transient drop doesn't kill
    // the faculty live-view feed.
    let uploaded = false;
    for (let i = 0; i < 3 && !uploaded; i++) {
      const { error: upErr } = await supabase.storage
        .from("viva-snapshots")
        .upload(path, blob, { contentType: "image/jpeg" });
      if (!upErr) {
        uploaded = true;
        break;
      }
      await new Promise((r) => setTimeout(r, 600 * Math.pow(2, i)));
    }
    if (!uploaded) return;

    try {
      await analyzeSnapshotFn({
        data: { attemptId: a.id, imageDataUrl: dataUrl },
      });
    } catch {
      /* ignore vision errors */
    }
  };

  // ----- Speech recognition controls -----
  const startListening = () => {
    const rec = recognitionRef.current ?? getSpeechRecognition();
    if (!rec) {
      toast.error("Speech recognition unsupported. Use Chrome or Edge.");
      return;
    }
    finalRef.current = "";
    setLiveTranscript("");
    rec.onresult = (e) => {
      let interim = "";
      let final = finalRef.current;
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i];
        const txt = res[0].transcript;
        if (res.isFinal) final += txt + " ";
        else interim += txt;
      }
      finalRef.current = final;
      setLiveTranscript(final + interim);
    };
    rec.onerror = (e) => {
      if (e.error !== "no-speech" && e.error !== "aborted") {
        toast.error(`Mic error: ${e.error}`);
      }
    };
    rec.onend = () => {
      // Auto-restart while user is "listening" to keep continuous capture
      if (recognitionRef.current && listening) {
        try {
          rec.start();
        } catch {
          /* ignore */
        }
      }
    };
    recognitionRef.current = rec;
    try {
      rec.start();
      setListening(true);
    } catch {
      /* ignore */
    }
  };

  const stopListening = () => {
    setListening(false);
    const rec = recognitionRef.current;
    if (rec) {
      rec.onend = null;
      try {
        rec.stop();
      } catch {
        /* ignore */
      }
    }
  };

  // ----- Begin attempt (called once faculty approves the start request) -----
  const beginAttempt = async (test: PublishedTest, attemptId: string) => {
    setStarting(true);
    try {
      // PRE-FLIGHT: verify camera + mic before any DB load or fullscreen.
      try {
        const probe = await navigator.mediaDevices.getUserMedia({
          video: true,
          audio: true,
        });
        // Stop probe immediately — proctor effect will reacquire.
        probe.getTracks().forEach((t) => t.stop());
      } catch (err) {
        const e = err as DOMException;
        toast.error(
          e?.name === "NotAllowedError"
            ? "Camera and microphone access are required. Please enable them and try again."
            : "Could not access camera or microphone. Check device permissions.",
        );
        setStarting(false);
        return;
      }

      try {
        await document.documentElement.requestFullscreen?.();
      } catch {
        /* ignore */
      }
      const { data: attemptRow } = await supabase
        .from("attempts")
        .select("id,test_id,status,ends_at")
        .eq("id", attemptId)
        .single();
      if (!attemptRow) throw new Error("Attempt not found");

      // Load this test's proctor configuration (defaults applied if columns are null).
      const { data: testRow } = await supabase
        .from("tests")
        .select("proctor_fps,proctor_resize,proctor_confidence")
        .eq("id", test.id)
        .single();
      const proctorConfig: ProctorConfig = {
        fps: Number(testRow?.proctor_fps ?? DEFAULT_PROCTOR_CONFIG.fps),
        resize: Number(testRow?.proctor_resize ?? DEFAULT_PROCTOR_CONFIG.resize),
        confidence: Number(testRow?.proctor_confidence ?? DEFAULT_PROCTOR_CONFIG.confidence),
      };

      const { data: aqRows } = await supabase
        .from("attempt_questions")
        .select("id,order_index,question_id,transcript,ai_score,ai_feedback")
        .eq("attempt_id", attemptId)
        .order("order_index", { ascending: true });

      const qIds = (aqRows ?? []).map((r) => r.question_id);
      const { data: qRows } = await supabase
        .from("questions")
        .select("id,prompt,topic")
        .in("id", qIds);
      const qMap = new Map<string, { prompt: string; topic: string | null }>();
      (qRows ?? []).forEach((q) => qMap.set(q.id, { prompt: q.prompt, topic: q.topic }));

      const questions: AttemptQuestion[] = (aqRows ?? []).map((r) => ({
        id: r.id,
        order_index: r.order_index,
        question_id: r.question_id,
        prompt: qMap.get(r.question_id)?.prompt ?? "(missing)",
        topic: qMap.get(r.question_id)?.topic ?? null,
        transcript: r.transcript,
        ai_score: r.ai_score === null ? null : Number(r.ai_score),
        ai_feedback: r.ai_feedback,
      }));

      setAttempt({
        id: attemptRow.id,
        test_id: attemptRow.test_id,
        status: attemptRow.status as ActiveAttempt["status"],
        ends_at: attemptRow.ends_at,
        duration_minutes: test.duration_minutes,
        title: test.title,
        questions,
        proctorConfig,
      });
      setIdx(0);
      setPaused(false);
      setLocked(false);
      setSubmitted(false);
      setScore(null);
      setQueueTest(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to start");
    } finally {
      setStarting(false);
    }
  };

  // ----- Request to start (from list) -----
  const joinQueue = async (test: PublishedTest) => {
    const { error } = await supabase.rpc("request_test_start", { _test_id: test.id });
    if (error) {
      toast.error(error.message);
      return;
    }
    setQueueTest(test);
    setApprovedAttemptId(null);
    setCountdownActive(false);
    setPermState("idle");
    setPermError(null);
  };

  // ----- Pre-test: probe permissions, then start 30s countdown -----
  const requestPermissions = async (): Promise<boolean> => {
    setPermState("checking");
    setPermError(null);
    try {
      const probe = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
      probe.getTracks().forEach((t) => t.stop());
      setPermState("granted");
      return true;
    } catch (err) {
      const e = err as DOMException;
      const msg =
        e?.name === "NotAllowedError"
          ? "Camera and microphone access is required to begin the test."
          : "Could not access camera or microphone. Please check device permissions.";
      setPermState("denied");
      setPermError(msg);
      return false;
    }
  };

  const beginPreTest = async () => {
    if (!queueTest || !approvedAttemptId) return;
    const ok = await requestPermissions();
    if (!ok) return;
    setCountdownSec(30);
    setCountdownActive(true);
  };

  // Countdown ticker — when reaches 0, fullscreen + start the attempt.
  useEffect(() => {
    if (!countdownActive) return;
    if (countdownSec <= 0) {
      setCountdownActive(false);
      const test = queueTest;
      const aid = approvedAttemptId;
      if (test && aid) void beginAttempt(test, aid);
      return;
    }
    const t = setTimeout(() => setCountdownSec((s) => s - 1), 1000);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [countdownActive, countdownSec]);


  // ----- Submit answer for current question -----
  const submitAnswer = async () => {
    const a = attemptRef.current;
    if (!a) return;
    const q = a.questions[idx];
    if (!q) return;
    const transcript = (finalRef.current || liveTranscript).trim();
    if (transcript.length === 0) {
      toast.error("Please speak your answer first.");
      return;
    }
    stopListening();
    setEvaluating(true);
    try {
      const res = await evaluateAttemptQuestionFn({
        data: { attemptQuestionId: q.id, transcript },
      });
      if (!res.ok) {
        toast.error(res.error);
        setEvaluating(false);
        return;
      }
      setAttempt((cur) =>
        cur
          ? {
              ...cur,
              questions: cur.questions.map((qq, i) =>
                i === idx
                  ? {
                      ...qq,
                      transcript,
                      ai_score: res.score,
                      ai_feedback: res.feedback,
                    }
                  : qq
              ),
            }
          : cur
      );
      // Move on
      if (idx + 1 >= a.questions.length) {
        await submitAttempt(false);
      } else {
        setIdx((i) => i + 1);
        setLiveTranscript("");
        finalRef.current = "";
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Evaluation failed");
    } finally {
      setEvaluating(false);
    }
  };

  const submitAttempt = async (auto = false) => {
    const a = attemptRef.current;
    if (!a || submittedRef.current) return;
    submittedRef.current = true;
    setSubmitted(true);
    stopListening();
    const { data, error } = await supabase.rpc("submit_attempt", {
      _attempt_id: a.id,
    });
    if (error) {
      toast.error(error.message);
      submittedRef.current = false;
      setSubmitted(false);
      return;
    }
    setScore(typeof data === "number" ? data : Number(data));
    if (auto) toast.info("Time's up — auto submitted.");
    if (document.fullscreenElement) {
      try {
        await document.exitFullscreen();
      } catch {
        /* ignore */
      }
    }
  };

  const fmt = (s: number) =>
    `${Math.floor(s / 60)
      .toString()
      .padStart(2, "0")}:${(s % 60).toString().padStart(2, "0")}`;

  // -------- VIEWS --------

  // Lobby
  if (queueTest && !attempt) {
    // 30-second instruction + countdown screen (after Start Test clicked)
    if (countdownActive) {
      return (
        <div className="fixed inset-0 z-40 bg-hero overflow-y-auto">
          <div className="absolute inset-0 grid-pattern pointer-events-none" />
          <div className="relative max-w-2xl mx-auto py-12 px-6 text-center">
            <motion.div
              key="countdown"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              className="rounded-3xl bg-background border border-border p-10 shadow-elevated"
            >
              <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-primary/10 text-primary text-xs font-medium mb-6">
                <span className="h-1.5 w-1.5 rounded-full bg-primary animate-pulse" />
                Get ready
              </div>
              <h2 className="font-display text-2xl font-semibold tracking-tight">
                {queueTest.title}
              </h2>
              <p className="mt-1 text-sm text-muted-foreground">
                Your viva will begin automatically.
              </p>

              <AnimatePresence mode="wait">
                <motion.div
                  key={countdownSec}
                  initial={{ scale: 0.85, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1 }}
                  exit={{ scale: 1.15, opacity: 0 }}
                  transition={{ duration: 0.35 }}
                  className="my-10 font-display text-8xl font-semibold tracking-tight text-gradient tabular-nums"
                >
                  {countdownSec}
                </motion.div>
              </AnimatePresence>

              <ul className="text-left text-sm text-muted-foreground space-y-2 max-w-md mx-auto">
                <li className="flex gap-2"><span>⛶</span><span>Stay in fullscreen for the entire test.</span></li>
                <li className="flex gap-2"><span>🚫</span><span>Do not switch tabs or applications.</span></li>
                <li className="flex gap-2"><span>📷</span><span>Keep your camera and microphone active.</span></li>
                <li className="flex gap-2"><span>🗣️</span><span>Provide clear, descriptive answers.</span></li>
              </ul>

              <button
                onClick={() => {
                  setCountdownActive(false);
                  setApprovedAttemptId(null);
                  setQueueTest(null);
                }}
                className="mt-8 text-xs text-muted-foreground hover:text-foreground"
              >
                Cancel
              </button>
            </motion.div>
          </div>
        </div>
      );
    }

    const isApproved = !!approvedAttemptId;

    return (
      <div className="max-w-2xl mx-auto py-12 text-center">
        <motion.div
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          className="rounded-3xl bg-background border border-border p-10 shadow-elevated"
        >
          <div className={`inline-flex items-center gap-2 px-3 py-1 rounded-full text-xs font-medium mb-6 ${
            isApproved ? "bg-success/15 text-success" : "bg-accent text-accent-foreground"
          }`}>
            <span className={`h-1.5 w-1.5 rounded-full animate-pulse ${isApproved ? "bg-success" : "bg-primary"}`} />
            {isApproved ? "Approved" : "Waiting room"}
          </div>
          <h2 className="font-display text-3xl font-semibold tracking-tight">
            {queueTest.title}
          </h2>
          <p className="mt-2 text-muted-foreground">{queueTest.classroom_name}</p>

          <div className="mt-10">
            {isApproved ? (
              <>
                <div className="font-display text-5xl font-semibold tracking-tight text-gradient">
                  You're approved
                </div>
                <p className="mt-3 text-sm text-muted-foreground">
                  Faculty has approved you. Click <strong>Start Test</strong> when you're ready.
                </p>
              </>
            ) : (
              <>
                <div className="font-display text-7xl font-semibold tracking-tight text-gradient">
                  {aheadOfMe === 0 && myPos !== null ? "You're up" : `#${(myPos ?? 0)}`}
                </div>
                <p className="mt-3 text-sm text-muted-foreground">
                  {activeStudentName
                    ? `${activeStudentName} is taking the viva now.`
                    : aheadOfMe === 0
                      ? "Awaiting faculty approval…"
                      : `${aheadOfMe} student${aheadOfMe === 1 ? "" : "s"} ahead of you.`}
                </p>
              </>
            )}
          </div>

          <div className="mt-10 grid grid-cols-3 gap-3 text-xs text-muted-foreground">
            <Tip icon="🎤" label="Mic ready" />
            <Tip icon="📷" label="Camera ready" />
            <Tip icon="⛶" label="Fullscreen on start" />
          </div>

          {isApproved && (
            <div className="mt-8 space-y-3">
              <button
                onClick={() => void beginPreTest()}
                disabled={permState === "checking" || starting}
                className="w-full text-sm font-semibold px-5 py-3 rounded-xl bg-foreground text-primary-foreground hover:opacity-90 disabled:opacity-50"
              >
                {permState === "checking" ? "Checking permissions…" : "Start Test →"}
              </button>
              {permState === "denied" && permError && (
                <div className="rounded-xl border border-destructive/40 bg-destructive/10 text-destructive px-4 py-3 text-xs text-left">
                  <div className="font-semibold mb-1">Permission required</div>
                  <p>{permError}</p>
                  <button
                    onClick={() => void beginPreTest()}
                    className="mt-2 text-xs font-semibold underline"
                  >
                    Retry permission
                  </button>
                </div>
              )}
            </div>
          )}

          <button
            onClick={() => {
              setQueueTest(null);
              setApprovedAttemptId(null);
            }}
            disabled={starting}
            className="mt-8 text-xs text-muted-foreground hover:text-foreground"
          >
            Leave waiting room
          </button>
        </motion.div>
      </div>
    );
  }

  // Test list
  if (!attempt) {
    return (
      <div className="space-y-8 max-w-3xl mx-auto">
        <header>
          <p className="text-sm text-muted-foreground">Available vivas</p>
          <h1 className="font-display text-3xl md:text-4xl font-semibold tracking-tight">
            My tests
          </h1>
        </header>
        {loading ? (
          <Empty text="Loading…" />
        ) : tests.length === 0 ? (
          <Empty text="No published tests yet. Your faculty will publish here." />
        ) : (
          <div className="space-y-3">
            {tests.map((t) => (
              <motion.div
                key={t.id}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                className="rounded-3xl bg-background border border-border p-6 shadow-soft flex flex-wrap items-center justify-between gap-4"
              >
                <div className="min-w-0">
                  <p className="text-xs text-muted-foreground">{t.classroom_name}</p>
                  <h2 className="font-display text-xl font-semibold tracking-tight">
                    {t.title}
                  </h2>
                  {t.description && (
                    <p className="text-sm text-muted-foreground mt-1 max-w-md">
                      {t.description}
                    </p>
                  )}
                  <div className="mt-3 flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
                    <span>🎤 {t.questions_per_student} viva questions</span>
                    <span>⏱ {t.duration_minutes} min</span>
                    <span>🎲 Pool of {t.pool_size}</span>
                  </div>
                </div>
                <button
                  onClick={() => joinQueue(t)}
                  className="text-sm font-medium px-5 py-2.5 rounded-xl bg-foreground text-primary-foreground hover:opacity-90"
                >
                  Join queue →
                </button>
              </motion.div>
            ))}
          </div>
        )}
      </div>
    );
  }

  // Submitted summary
  if (submitted) {
    return (
      <div className="max-w-2xl mx-auto py-8">
        <div className="text-center mb-8">
          <motion.div
            initial={{ scale: 0.9, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            transition={{ type: "spring", bounce: 0.3 }}
            className="mx-auto h-20 w-20 rounded-full bg-success/15 text-success flex items-center justify-center mb-6"
          >
            <svg width="36" height="36" viewBox="0 0 24 24" fill="none">
              <path d="M5 12l5 5L20 7" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </motion.div>
          <h2 className="font-display text-3xl font-semibold tracking-tight">Viva complete</h2>
          <p className="mt-2 text-muted-foreground">Your responses have been evaluated and sent to faculty.</p>
          <div className="mt-8 rounded-3xl bg-background border border-border p-8">
            <div className="text-xs text-muted-foreground">AI score</div>
            <div className="font-display text-6xl font-semibold tracking-tight text-gradient mt-1">
              {score !== null ? `${Math.round(score)}%` : "—"}
            </div>
          </div>
        </div>
        <div className="space-y-3">
          {attempt.questions.map((q, i) => (
            <div key={q.id} className="rounded-2xl bg-background border border-border p-5">
              <div className="flex items-center justify-between gap-3 mb-2">
                <div className="text-xs text-muted-foreground">Question {i + 1}</div>
                <div className="text-xs font-semibold">
                  {q.ai_score !== null ? `${Math.round(q.ai_score)}%` : "—"}
                </div>
              </div>
              <p className="text-sm font-medium">{q.prompt}</p>
              {q.transcript && (
                <p className="mt-3 text-sm text-muted-foreground italic">"{q.transcript}"</p>
              )}
              {q.ai_feedback && (
                <p className="mt-2 text-xs text-muted-foreground">{q.ai_feedback}</p>
              )}
            </div>
          ))}
        </div>
        <button
          onClick={() => {
            setAttempt(null);
            void reloadTests();
          }}
          className="mt-8 mx-auto block text-sm font-medium px-4 py-2.5 rounded-xl bg-background border border-border hover:border-foreground/30"
        >
          Back to tests
        </button>
      </div>
    );
  }

  if (locked) {
    return (
      <div className="max-w-xl mx-auto py-8 text-center">
        <div className="mx-auto h-20 w-20 rounded-full bg-destructive/15 text-destructive flex items-center justify-center mb-6">
          <svg width="36" height="36" viewBox="0 0 24 24" fill="none">
            <path d="M5 11V7a7 7 0 0114 0v4M5 11h14v10H5z" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </div>
        <h2 className="font-display text-3xl font-semibold tracking-tight">Attempt locked</h2>
        <p className="mt-2 text-muted-foreground">Your faculty denied the resume request. Please contact them.</p>
        <button
          onClick={() => setAttempt(null)}
          className="mt-8 text-sm font-medium px-4 py-2.5 rounded-xl bg-background border border-border"
        >
          Back to tests
        </button>
      </div>
    );
  }

  // Active viva
  const currentQ = attempt.questions[idx];
  const progress = ((idx + (currentQ?.ai_score !== null ? 1 : 0)) / attempt.questions.length) * 100;

  return (
    <div className="fixed inset-0 bg-hero z-40 overflow-y-auto">
      <div className="absolute inset-0 grid-pattern pointer-events-none" />

      {/* Top bar */}
      <div className="relative px-6 py-4 flex items-center justify-between border-b border-border bg-background/80 backdrop-blur-md sticky top-0 z-10">
        <div className="flex items-center gap-4 min-w-0">
          <div className="font-display font-semibold truncate">{attempt.title}</div>
          <span className="text-xs text-muted-foreground">
            Q {idx + 1} / {attempt.questions.length}
          </span>
        </div>
        <div className="flex items-center gap-4">
          <div className="text-sm font-mono tabular-nums">{fmt(secondsLeft)}</div>
          <span className="h-2 w-2 rounded-full bg-destructive animate-pulse" />
          <span className="text-xs text-muted-foreground">REC</span>
        </div>
      </div>
      {/* Progress */}
      <div className="relative h-1 bg-secondary">
        <motion.div
          className="h-full bg-foreground"
          animate={{ width: `${progress}%` }}
          transition={{ duration: 0.4 }}
        />
      </div>

      {/* Paused overlay */}
      <AnimatePresence>
        {paused && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="absolute inset-0 z-30 bg-background/95 backdrop-blur-sm flex items-center justify-center p-6"
          >
            <div className="max-w-md text-center">
              <div className="mx-auto h-16 w-16 rounded-full bg-warning/20 text-warning-foreground flex items-center justify-center mb-4">
                ⏸
              </div>
              <h3 className="font-display text-2xl font-semibold">Viva paused</h3>
              <p className="mt-2 text-sm text-muted-foreground">
                A violation was detected. Awaiting faculty approval to resume.
              </p>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Question */}
      <div className="relative max-w-3xl mx-auto px-6 py-12">
        {currentQ ? (
          <motion.div
            key={currentQ.id}
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            className="rounded-3xl bg-background border border-border p-8 shadow-elevated"
          >
            {currentQ.topic && (
              <div className="text-xs font-medium text-primary mb-2">{currentQ.topic}</div>
            )}
            <h2 className="font-display text-2xl md:text-3xl font-semibold tracking-tight leading-snug">
              {currentQ.prompt}
            </h2>

            {/* Transcript box */}
            <div className="mt-8 rounded-2xl bg-surface border border-border p-5 min-h-[160px]">
              <div className="flex items-center justify-between mb-3">
                <div className="text-xs font-medium text-muted-foreground">
                  Live transcript
                </div>
                {listening && <Waveform />}
              </div>
              <p className="text-sm leading-relaxed whitespace-pre-wrap min-h-[80px]">
                {liveTranscript || (
                  <span className="text-muted-foreground">
                    {listening ? "Listening… speak your answer." : "Tap the mic to start speaking."}
                  </span>
                )}
              </p>
            </div>

            <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
              <button
                onClick={listening ? stopListening : startListening}
                className={`inline-flex items-center gap-2 text-sm font-medium px-5 py-3 rounded-xl transition-colors ${
                  listening
                    ? "bg-destructive/10 text-destructive hover:bg-destructive/20"
                    : "bg-foreground text-primary-foreground hover:opacity-90"
                }`}
              >
                {listening ? <>■ Stop</> : <>🎤 Start speaking</>}
              </button>
              <button
                onClick={submitAnswer}
                disabled={evaluating || liveTranscript.trim().length === 0}
                className="inline-flex items-center gap-2 text-sm font-medium px-5 py-3 rounded-xl bg-background border border-border hover:border-foreground/30 disabled:opacity-50"
              >
                {evaluating ? (
                  <>
                    <span className="inline-block h-4 w-4 rounded-full border-2 border-foreground/30 border-t-foreground animate-spin" />
                    Evaluating…
                  </>
                ) : idx + 1 >= attempt.questions.length ? (
                  <>Submit viva →</>
                ) : (
                  <>Submit & next →</>
                )}
              </button>
            </div>
          </motion.div>
        ) : null}

        <p className="mt-6 text-center text-xs text-muted-foreground">
          Stay in fullscreen. Switching tabs or windows pauses your viva.
        </p>
      </div>

      {/* Webcam corner */}
      <div className="fixed bottom-6 right-6 z-20 rounded-2xl overflow-hidden border border-border shadow-elevated bg-background w-44">
        <div className="relative">
          <video
            ref={videoRef}
            muted
            playsInline
            className="w-44 h-32 object-cover bg-black"
          />
          <AnimatePresence>
            {proctorAlert && (
              <motion.div
                initial={{ opacity: 0, y: -4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
                className="absolute inset-x-0 top-0 px-2 py-1 text-[10px] font-medium text-center bg-destructive text-destructive-foreground"
              >
                {proctorAlert}
              </motion.div>
            )}
          </AnimatePresence>
        </div>
        <canvas ref={canvasRef} className="hidden" />
        <div className="px-3 py-1.5 text-[10px] text-muted-foreground flex items-center justify-between gap-1.5">
          <span className="flex items-center gap-1.5">
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                connState === "online"
                  ? "bg-destructive animate-pulse"
                  : connState === "offline"
                    ? "bg-muted-foreground"
                    : "bg-warning animate-pulse"
              }`}
            />
            {connState === "online" ? "AI proctor" : connState === "offline" ? "Offline" : "Reconnecting"}
          </span>
          <span className="tabular-nums">
            <span className={phoneStrikes > 0 ? "text-destructive font-medium" : ""}>
              📱{phoneStrikes}
            </span>
            <span className="mx-1">·</span>
            <span className={multiStrikes > 0 ? "text-destructive font-medium" : ""}>
              👥{multiStrikes}
            </span>
          </span>
        </div>
        {attempt?.proctorConfig && (
          <div className="px-3 pb-1.5 text-[9px] text-muted-foreground/70 font-mono text-center">
            {attempt.proctorConfig.fps} fps · {attempt.proctorConfig.resize}px · conf {attempt.proctorConfig.confidence.toFixed(2)}
          </div>
        )}
      </div>
    </div>
  );
}


// ---- helpers ----

function Empty({ text }: { text: string }) {
  return (
    <div className="rounded-3xl bg-background border border-border p-10 text-center text-sm text-muted-foreground">
      {text}
    </div>
  );
}

function Tip({ icon, label }: { icon: string; label: string }) {
  return (
    <div className="rounded-xl bg-surface border border-border p-3">
      <div className="text-lg">{icon}</div>
      <div className="mt-1 text-xs">{label}</div>
    </div>
  );
}

function Waveform() {
  return (
    <div className="flex items-end gap-0.5 h-4">
      {[0, 1, 2, 3, 4].map((i) => (
        <motion.span
          key={i}
          className="w-0.5 bg-destructive rounded-full"
          animate={{ height: ["20%", "100%", "40%", "80%", "30%"] }}
          transition={{
            duration: 0.9,
            repeat: Infinity,
            delay: i * 0.08,
            ease: "easeInOut",
          }}
        />
      ))}
    </div>
  );
}
