import { createFileRoute } from "@tanstack/react-router";
import { motion, AnimatePresence } from "framer-motion";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { submitAndEvaluateAttemptFn, analyzeSnapshotFn } from "@/server/ai.functions";
import {
  Proctor,
  PHONE_STRIKE_LIMIT,
  MULTI_PERSON_STRIKE_LIMIT,
  type ProctorEvent,
} from "@/lib/proctor";
import { DEFAULT_PROCTOR_CONFIG, type ProctorConfig } from "@/lib/proctor-config";
import { activateLockdown } from "@/lib/exam-lockdown";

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
  difficulty: string | null;
  max_marks: number;
  /** Local working answer text (typing primary, mic secondary). */
  answer: string;
  /** Saved (persisted) answer text — used to detect dirty state. */
  savedAnswer: string;
  marked: boolean;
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

interface SubmittedSummary {
  score: number | null;
  questions: Array<{
    prompt: string;
    answer: string;
    ai_score: number | null;
    ai_feedback: string | null;
    marks_awarded: number | null;
    max_marks: number;
  }>;
}

type ViolationType = "tab_switch" | "blur" | "fullscreen_exit" | "other";
type LobbyStatus = "waiting" | "approved" | "active" | "rejected" | "cancelled" | "expired";

interface LobbyRequestRow {
  id: string;
  test_id: string;
  student_id: string;
  status: "pending" | "approved" | "rejected" | "cancelled" | "expired";
  attempt_id: string | null;
}

// ------------ Web Speech wrapper ------------
type WebkitWindow = typeof window & {
  webkitSpeechRecognition?: new () => SpeechRecognitionLike;
  SpeechRecognition?: new () => SpeechRecognitionLike;
};
interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult:
    | ((e: {
        resultIndex: number;
        results: ArrayLike<{ 0: { transcript: string }; isFinal: boolean; length: number }>;
      }) => void)
    | null;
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
  const [lobbyStatus, setLobbyStatus] = useState<LobbyStatus>("waiting");
  const [countdownActive, setCountdownActive] = useState(false);
  const [countdownSec, setCountdownSec] = useState(30);
  const [permState, setPermState] = useState<"idle" | "checking" | "granted" | "denied">("idle");
  const [permError, setPermError] = useState<string | null>(null);

  // Security checks state
  const [checks, setChecks] = useState({
    fullscreen: false,
    camera: false,
    mic: false,
  });

  // Attempt state
  const [starting, setStarting] = useState(false);
  const [attempt, setAttempt] = useState<ActiveAttempt | null>(null);
  const [idx, setIdx] = useState(0);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [submitted, setSubmitted] = useState(false);
  const [submittedSummary, setSubmittedSummary] = useState<SubmittedSummary | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [paused, setPaused] = useState(false);
  const [locked, setLocked] = useState(false);

  // Monitor fullscreen for security checks
  useEffect(() => {
    const onFsChange = () => {
      setChecks((prev) => ({ ...prev, fullscreen: !!document.fullscreenElement }));
    };
    document.addEventListener("fullscreenchange", onFsChange);
    return () => document.removeEventListener("fullscreenchange", onFsChange);
  }, []);

  // Voice state — appends to current question's answer
  const [listening, setListening] = useState(false);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const interimRef = useRef<string>("");

  // Webcam
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const proctorRef = useRef<Proctor | null>(null);
  const snapshotBufferRef = useRef<
    Array<{ path: string; blob: Blob; anomaly?: string; attemptId: string }>
  >([]);

  // Proctor visible state
  const [phoneStrikes, setPhoneStrikes] = useState(0);
  const [multiStrikes, setMultiStrikes] = useState(0);
  const [proctorAlert, setProctorAlert] = useState<string | null>(null);
  const [connState, setConnState] = useState<"online" | "offline" | "reconnecting">("online");

  const attemptRef = useRef<ActiveAttempt | null>(null);
  const submittedRef = useRef(false);
  const idxRef = useRef(0);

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
    const { data: cls } = await supabase.from("classrooms").select("id,name").in("id", ids);
    const nameMap = new Map<string, string>();
    (cls ?? []).forEach((c) => nameMap.set(c.id, c.name));

    const { data: t } = await supabase
      .from("tests")
      .select(
        "id,classroom_id,title,description,duration_minutes,questions_per_student,pool_question_ids,status",
      )
      .in("classroom_id", ids)
      .eq("status", "published")
      .order("created_at", { ascending: false });

    // Fetch existing attempts for these tests by this student
    const testIds = (t ?? []).map((test) => test.id);
    const { data: atts } = await supabase
      .from("attempts")
      .select("test_id,status")
      .eq("student_id", user.id)
      .in("test_id", testIds);

    const submittedTestIds = new Set(
      (atts ?? [])
        .filter((a) => a.status === "submitted" || a.status === "locked")
        .map((a) => a.test_id),
    );

    setTests(
      (t ?? [])
        .filter((row) => !submittedTestIds.has(row.id))
        .map((row) => ({
          id: row.id,
          classroom_id: row.classroom_id,
          classroom_name: nameMap.get(row.classroom_id) ?? "Classroom",
          title: row.title,
          description: row.description,
          duration_minutes: row.duration_minutes,
          questions_per_student: row.questions_per_student,
          pool_size: (row.pool_question_ids ?? []).length,
        })),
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
        () => void reloadTests(),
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
  useEffect(() => {
    idxRef.current = idx;
  }, [idx]);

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
        setLobbyStatus("approved");
        setApprovedAttemptId(req.attempt_id);
        setMyPos(null);
        setAheadOfMe(0);
        setActiveStudentName(null);
        return;
      }
      if (req.status === "rejected") {
        setLobbyStatus("rejected");
        toast.error("Faculty rejected your start request.");
        setQueueTest(null);
        return;
      }
      if (req.status === "cancelled" || req.status === "expired") {
        setLobbyStatus(req.status);
        setQueueTest(null);
        return;
      }

      setLobbyStatus("waiting");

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

    [user, queueTest],
  );

  useEffect(() => {
    if (!queueTest) return;
    void refreshQueue(queueTest.id);
    const ch = supabase
      .channel(`start-requests-${queueTest.id}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "start_requests",
          filter: `test_id=eq.${queueTest.id}`,
        },
        () => void refreshQueue(queueTest.id),
      )
      .subscribe();
    return () => {
      void supabase.removeChannel(ch);
    };
  }, [queueTest, refreshQueue]);

  // Dedicated lobby subscription: listens only to this student's queue row and
  // applies status changes directly, so the Start Test button is not dependent
  // on audit-log ordering or a full queue refresh.
  useEffect(() => {
    if (!queueTest || !user) return;

    const applyLobbyRow = (row: LobbyRequestRow) => {
      if (row.test_id !== queueTest.id || row.student_id !== user.id) return;
      if (row.status === "approved" && row.attempt_id) {
        setLobbyStatus("approved");
        setApprovedAttemptId(row.attempt_id);
        setMyPos(null);
        setAheadOfMe(0);
        setActiveStudentName(null);
        return;
      }
      if (row.status === "pending") setLobbyStatus("waiting");
      if (row.status === "rejected") {
        setLobbyStatus("rejected");
        setApprovedAttemptId(null);
        toast.error("Faculty rejected your start request.");
        setQueueTest(null);
      }
      if (row.status === "cancelled" || row.status === "expired") {
        setLobbyStatus(row.status);
        setApprovedAttemptId(null);
        toast.info("This lobby request is no longer active.");
        setQueueTest(null);
      }
    };

    const ch = supabase
      .channel(`student-lobby-${user.id}-${queueTest.id}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "start_requests",
          filter: `student_id=eq.${user.id}`,
        },
        (payload) => {
          const row = (payload.new ?? payload.old) as LobbyRequestRow | null;
          if (row) applyLobbyRow(row);
        },
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(ch);
    };
  }, [queueTest, user]);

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
  // Strict mode: each violation increments a counter. After 3 total
  // violations the attempt is auto-submitted with a zero score.
  const violationCountRef = useRef(0);
  const VIOLATION_AUTO_LIMIT = 3;

  useEffect(() => {
    if (!attempt || submitted || locked) return;
    const logViolation = async (type: ViolationType) => {
      const a = attemptRef.current;
      if (!a) return;
      try {
        await supabase
          .from("violations")
          .insert({ attempt_id: a.id, type, details: { at: Date.now() } });
      } catch {
        /* non-fatal */
      }
    };
    const handleViolation = async (type: ViolationType) => {
      const a = attemptRef.current;
      if (!a || submittedRef.current) return;
      await logViolation(type);
      violationCountRef.current += 1;
      const n = violationCountRef.current;
      if (n >= VIOLATION_AUTO_LIMIT) {
        toast.error("Repeated violations — auto-submitting with zero.");
        try {
          await supabase.rpc("force_zero_attempt", {
            _attempt_id: a.id,
            _reason: `${type} x${n}`,
          });
        } catch {
          /* ignore */
        }
        setLocked(true);
        setSubmitted(true);
        return;
      }
      toast.warning(`Warning ${n}/${VIOLATION_AUTO_LIMIT}: ${type.replace("_", " ")} detected.`);
      // Try to re-enter fullscreen automatically on exit
      if (type === "fullscreen_exit") {
        try {
          await document.documentElement.requestFullscreen?.();
        } catch {
          /* user must re-enter manually */
        }
      }
    };
    const onVis = () => {
      if (document.hidden) void handleViolation("tab_switch");
    };
    const onBlur = () => void handleViolation("blur");
    const onFs = () => {
      if (!document.fullscreenElement) void handleViolation("fullscreen_exit");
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

  // ----- Exam Lockdown (right-click, copy/paste, keyboard shortcuts) -----
  useEffect(() => {
    if (!attempt || submitted || locked) return;
    const cleanup = activateLockdown(() => {
      // Dev tools detection — log as violation
      const a = attemptRef.current;
      if (a && !submittedRef.current) {
        void supabase.from("violations").insert({
          attempt_id: a.id,
          type: "other",
          details: { source: "devtools_heuristic", at: Date.now() },
        });
        toast.warning("Developer tools detected — this has been logged.");
      }
    });
    return cleanup;
  }, [attempt, submitted, locked]);

  // ----- Camera Stream Health Monitor -----
  const cameraViolationCountRef = useRef(0);
  const CAMERA_VIOLATION_LIMIT = 3;
  useEffect(() => {
    if (!attempt || submitted || locked) return;
    const itv = setInterval(() => {
      const stream = streamRef.current;
      if (!stream) return;
      const videoTracks = stream.getVideoTracks();
      const allDead =
        videoTracks.length === 0 || videoTracks.every((t) => t.readyState === "ended" || t.muted);
      if (allDead) {
        cameraViolationCountRef.current += 1;
        const n = cameraViolationCountRef.current;
        const a = attemptRef.current;
        if (a && !submittedRef.current) {
          void supabase.from("violations").insert({
            attempt_id: a.id,
            type: "other",
            details: { source: "camera_off", count: n, at: Date.now() },
          });
          if (n >= CAMERA_VIOLATION_LIMIT) {
            toast.error("Camera disabled repeatedly — auto-submitting.");
            void supabase.rpc("force_zero_attempt", { _attempt_id: a.id, _reason: "camera_off" });
            submittedRef.current = true;
            setLocked(true);
            setSubmitted(true);
          } else {
            toast.warning(
              `Camera appears off (${n}/${CAMERA_VIOLATION_LIMIT}). Please re-enable your camera.`,
            );
          }
        }
      }
    }, 2000);
    return () => clearInterval(itv);
  }, [attempt, submitted, locked]);

  // ----- Realtime: faculty resume / lock -----
  useEffect(() => {
    if (!attempt) return;
    const channel = supabase
      .channel(`attempt-${attempt.id}`)
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "attempts",
          filter: `id=eq.${attempt.id}`,
        },
        (payload) => {
          const newRow = payload.new as { status: ActiveAttempt["status"] };
          if (newRow.status === "in_progress") {
            setPaused(false);
            toast.success("Resume approved by faculty.");
          } else if (newRow.status === "paused") {
            setPaused(true);
            toast.info("Faculty paused this viva.");
          } else if (newRow.status === "locked") {
            setLocked(true);
            setPaused(false);
            toast.error("Faculty denied resume — attempt locked.");
          }
        },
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
          videoRef.current.muted = true;
          await videoRef.current.play().catch(() => undefined);
        }

        if (videoRef.current) {
          const proctor = new Proctor({
            attemptId: attempt.id,
            video: videoRef.current,
            config: attempt.proctorConfig,
            onConnectionChange: (s) => setConnState(s),
            onEvent: (e: ProctorEvent) => {
              if (e.kind === "phone") setPhoneStrikes(e.count);
              else setMultiStrikes(e.count);
              // Anomaly-triggered immediate snapshot for faculty awareness
              void captureAndUpload(e.kind);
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
              setSubmittedSummary({ score: 0, questions: [] });
            },
          });
          proctorRef.current = proctor;
          void proctor.start();
        }

        // Faculty live-view snapshots: every 1.2s for low-latency monitoring.
        snapTimer = setInterval(() => void captureAndUpload(), 1200);
        setTimeout(() => void captureAndUpload(), 300);
      } catch (err) {
        const e = err as DOMException;
        const msg =
          e?.name === "NotAllowedError"
            ? "Camera and microphone access are required to take this viva."
            : "Failed to access camera/microphone. Please check device permissions.";
        toast.error(msg);
        setAttempt(null);
      }
    })();

    // Drain buffered snapshots when connectivity returns
    const onOnline = () => void drainSnapshotBuffer();
    window.addEventListener("online", onOnline);

    return () => {
      cancelled = true;
      if (snapTimer) clearInterval(snapTimer);
      window.removeEventListener("online", onOnline);
      proctorRef.current?.stop();
      proctorRef.current = null;
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt?.id, submitted, locked]);

  const drainSnapshotBuffer = async () => {
    const queue = snapshotBufferRef.current;
    if (queue.length === 0) return;
    const items = queue.splice(0, queue.length);
    for (const item of items) {
      const { error } = await supabase.storage
        .from("viva-snapshots")
        .upload(item.path, item.blob, { contentType: "image/jpeg", upsert: false });
      if (error) {
        snapshotBufferRef.current.push(item);
        continue;
      }
      await supabase.from("attempt_snapshots").insert({
        attempt_id: item.attemptId,
        storage_path: item.path,
        ai_verdict: item.anomaly ?? "buffered",
      });
    }
  };

  const captureAndUpload = async (anomaly?: string) => {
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
    // Higher quality on anomaly frames so faculty can verify
    const quality = anomaly ? 0.7 : 0.55;
    const dataUrl = c.toDataURL("image/jpeg", quality);
    const blob = await (await fetch(dataUrl)).blob();
    const path = `${user.id}/${a.id}/${Date.now()}.jpg`;

    // 1) Upload to storage with retry + offline buffer fallback.
    let uploaded = false;
    for (let i = 0; i < 3 && !uploaded; i++) {
      const { error: upErr } = await supabase.storage
        .from("viva-snapshots")
        .upload(path, blob, { contentType: "image/jpeg", upsert: false });
      if (!upErr) {
        uploaded = true;
        break;
      }
      await new Promise((r) => setTimeout(r, 400 * Math.pow(2, i)));
    }
    if (!uploaded) {
      // Buffer locally; flushed by drainSnapshotBuffer() when back online
      snapshotBufferRef.current.push({ path, blob, anomaly, attemptId: a.id });
      return;
    }

    // 2) Insert DB row so faculty's realtime subscription fires.
    const { data: snapRow } = await supabase
      .from("attempt_snapshots")
      .insert({
        attempt_id: a.id,
        storage_path: path,
        ai_verdict: anomaly ?? null,
      })
      .select()
      .single();

    if (snapRow) {
      // 3) Broadcast to proctoring channel for sub-second UI updates
      const { data: signed } = await supabase.storage
        .from("viva-snapshots")
        .createSignedUrl(path, 60);

      if (signed?.signedUrl) {
        await supabase.channel("proctoring").send({
          type: "broadcast",
          event: "snapshot",
          payload: {
            attempt_id: a.id,
            url: signed.signedUrl,
            at: new Date().toISOString(),
            anomaly: anomaly ?? null,
          },
        });
      }
    }

    // 3) Best-effort vision verdict (separate, may fail silently).
    try {
      await analyzeSnapshotFn({
        data: { attemptId: a.id, imageDataUrl: dataUrl },
      });
    } catch {
      /* ignore vision errors */
    }
  };

  // ----- Speech recognition (appends to current question's answer) -----
  const startListening = () => {
    const rec = recognitionRef.current ?? getSpeechRecognition();
    if (!rec) {
      toast.error("Speech recognition unsupported. Use Chrome or Edge, or type your answer.");
      return;
    }
    interimRef.current = "";
    rec.onresult = (e) => {
      let interim = "";
      let finalChunk = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i];
        const txt = res[0].transcript;
        if (res.isFinal) finalChunk += txt;
        else interim += txt;
      }
      if (finalChunk) {
        // Append finalized chunk to the current answer.
        appendToAnswer(finalChunk);
      }
      interimRef.current = interim;
      // Force re-render so interim shows under textarea.
      setListening((v) => v);
    };
    rec.onerror = (e) => {
      if (e.error !== "no-speech" && e.error !== "aborted") {
        toast.error(`Mic error: ${e.error}`);
      }
    };
    rec.onend = () => {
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
    interimRef.current = "";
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

  const appendToAnswer = (chunk: string) => {
    setAttempt((cur) => {
      if (!cur) return cur;
      const i = idxRef.current;
      const qs = cur.questions.slice();
      const q = qs[i];
      if (!q) return cur;
      const sep = q.answer && !q.answer.endsWith(" ") ? " " : "";
      qs[i] = { ...q, answer: q.answer + sep + chunk.trim() + " " };
      return { ...cur, questions: qs };
    });
  };

  // ----- Begin attempt (called once faculty approves the start request) -----
  const beginAttempt = async (test: PublishedTest, attemptId: string) => {
    setStarting(true);
    try {
      try {
        const probe = await navigator.mediaDevices.getUserMedia({
          video: true,
          audio: true,
        });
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

      // Use snapshot columns — these are RLS-readable by the student.
      const { data: aqRows } = await supabase
        .from("attempt_questions")
        .select(
          "id,order_index,question_id,prompt_snapshot,topic_snapshot,difficulty_snapshot,max_marks_snapshot,transcript",
        )
        .eq("attempt_id", attemptId)
        .order("order_index", { ascending: true });

      const questions: AttemptQuestion[] = (aqRows ?? []).map((r) => {
        const prompt = (r.prompt_snapshot ?? "").trim();
        const saved = r.transcript ?? "";
        return {
          id: r.id,
          order_index: r.order_index,
          question_id: r.question_id,
          prompt: prompt || "Question text unavailable. Please notify your faculty.",
          topic: r.topic_snapshot ?? null,
          difficulty: r.difficulty_snapshot ?? null,
          max_marks: Number(r.max_marks_snapshot ?? 10),
          answer: saved,
          savedAnswer: saved,
          marked: false,
        };
      });

      if (questions.length === 0) {
        toast.error("No questions assigned to this attempt. Contact your faculty.");
        setStarting(false);
        return;
      }

      const { error: upErr } = await supabase
        .from("attempts")
        .update({
          status: "in_progress",
          started_at: new Date().toISOString(),
        })
        .eq("id", attemptId);
      if (upErr) throw upErr;

      setAttempt({
        id: attemptRow.id,
        test_id: attemptRow.test_id,
        status: "in_progress",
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
      setSubmittedSummary(null);
      setQueueTest(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to start");
    } finally {
      setStarting(false);
    }
  };

  // ----- Request to start -----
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

  const requestPermissions = async (): Promise<boolean> => {
    setPermState("checking");
    setPermError(null);
    try {
      const probe = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
      probe.getTracks().forEach((t) => t.stop());
      setPermState("granted");
      setChecks((prev) => ({ ...prev, camera: true, mic: true }));
      return true;
    } catch (err) {
      const e = err as DOMException;
      const msg =
        e?.name === "NotAllowedError"
          ? "Camera and microphone access is required to begin the test."
          : "Could not access camera or microphone. Please check device permissions.";
      setPermState("denied");
      setPermError(msg);
      setChecks((prev) => ({ ...prev, camera: false, mic: false }));
      return false;
    }
  };

  const toggleFullscreen = async () => {
    if (document.fullscreenElement) {
      try {
        await document.exitFullscreen();
      } catch (err) {
        console.error(err);
      }
    } else {
      try {
        await document.documentElement.requestFullscreen();
      } catch (err) {
        console.error(err);
      }
    }
  };

  const beginPreTest = async () => {
    if (!queueTest || !approvedAttemptId) return;

    const ok = await requestPermissions();
    if (!ok) return;

    // Only start timer if all checks are already green (unlikely on first click)
    // or if they become green via interaction.
    if (checks.fullscreen && checks.camera && checks.mic) {
      setCountdownSec(30);
      setCountdownActive(true);
    }
  };

  // Automatically start or resume timer when all checks become green
  useEffect(() => {
    if (approvedAttemptId && !countdownActive && checks.fullscreen && checks.camera && checks.mic) {
      // Only set to 30 if it hasn't started yet
      if (countdownSec === 0 || countdownSec === 30) {
        setCountdownSec(30);
      }
      setCountdownActive(true);
    }
  }, [checks, approvedAttemptId, countdownActive, countdownSec]);

  // Security enforcement during 30s countdown
  useEffect(() => {
    if (submitted || locked) {
      setCountdownActive(false);
      return;
    }
    if (countdownActive && !checks.fullscreen) {
      setCountdownActive(false);
      toast.warning("Test paused: Please re-enter fullscreen to continue the countdown.");
    }
  }, [checks.fullscreen, countdownActive, submitted, locked]);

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

  // ----- Per-question editing -----
  const setCurrentAnswer = (text: string) => {
    setAttempt((cur) => {
      if (!cur) return cur;
      const qs = cur.questions.slice();
      const q = qs[idxRef.current];
      if (!q) return cur;
      qs[idxRef.current] = { ...q, answer: text };
      return { ...cur, questions: qs };
    });
  };
  const clearCurrent = () => {
    if (listening) stopListening();
    setCurrentAnswer("");
  };
  const toggleMark = () => {
    setAttempt((cur) => {
      if (!cur) return cur;
      const qs = cur.questions.slice();
      const q = qs[idxRef.current];
      if (!q) return cur;
      qs[idxRef.current] = { ...q, marked: !q.marked };
      return { ...cur, questions: qs };
    });
  };

  // ----- Autosave (debounced) -----
  const lastSavedRef = useRef<Map<string, string>>(new Map());
  useEffect(() => {
    if (!attempt || submitted || locked) return;
    const t = setTimeout(() => {
      const a = attemptRef.current;
      if (!a) return;
      a.questions.forEach((q) => {
        const last = lastSavedRef.current.get(q.id) ?? q.savedAnswer;
        if (q.answer !== last) {
          void supabase.from("attempt_questions").update({ transcript: q.answer }).eq("id", q.id);
          lastSavedRef.current.set(q.id, q.answer);
        }
      });
    }, 1500);
    return () => clearTimeout(t);
  }, [attempt, submitted, locked]);

  // Save on navigation away from a question (immediate).
  const goTo = (newIdx: number) => {
    if (listening) stopListening();
    const a = attemptRef.current;
    if (a) {
      const q = a.questions[idxRef.current];
      if (q && q.answer !== q.savedAnswer) {
        void supabase.from("attempt_questions").update({ transcript: q.answer }).eq("id", q.id);
        lastSavedRef.current.set(q.id, q.answer);
        // Optimistically update savedAnswer.
        setAttempt((cur) =>
          cur
            ? {
                ...cur,
                questions: cur.questions.map((qq) =>
                  qq.id === q.id ? { ...qq, savedAnswer: qq.answer } : qq,
                ),
              }
            : cur,
        );
      }
    }
    setIdx(Math.max(0, Math.min((a?.questions.length ?? 1) - 1, newIdx)));
  };

  // ----- Submit attempt -----
  const submitAttempt = async (auto = false) => {
    const a = attemptRef.current;
    if (!a || submittedRef.current) return;
    submittedRef.current = true;
    setSubmitting(true);
    if (listening) stopListening();
    try {
      const res = await submitAndEvaluateAttemptFn({
        data: {
          attemptId: a.id,
          answers: a.questions.map((q) => ({
            attemptQuestionId: q.id,
            transcript: q.answer.trim(),
          })),
        },
      });
      // Pull the per-question results back from DB for the summary.
      const { data: rows } = await supabase
        .from("attempt_questions")
        .select(
          "id,order_index,prompt_snapshot,transcript,ai_score,ai_feedback,marks_awarded,max_marks_snapshot",
        )
        .eq("attempt_id", a.id)
        .order("order_index", { ascending: true });
      setSubmittedSummary({
        score: res.ok ? (res.score ?? null) : null,
        questions: (rows ?? []).map((r) => ({
          prompt: r.prompt_snapshot ?? "",
          answer: r.transcript ?? "",
          ai_score: r.ai_score === null ? null : Number(r.ai_score),
          ai_feedback: r.ai_feedback,
          marks_awarded: r.marks_awarded === null ? null : Number(r.marks_awarded),
          max_marks: Number(r.max_marks_snapshot ?? 10),
        })),
      });
      setSubmitted(true);
      if (auto) toast.info("Time's up — auto submitted.");
      if (document.fullscreenElement) {
        try {
          await document.exitFullscreen();
        } catch {
          /* ignore */
        }
      }
    } catch (err) {
      submittedRef.current = false;
      toast.error(err instanceof Error ? err.message : "Submission failed");
    } finally {
      setSubmitting(false);
    }
  };

  const fmt = (s: number) =>
    `${Math.floor(s / 60)
      .toString()
      .padStart(2, "0")}:${(s % 60).toString().padStart(2, "0")}`;

  // -------- VIEWS --------

  // Lobby
  if (queueTest && !attempt) {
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
                <li>Stay in fullscreen for the entire test.</li>
                <li>Do not switch tabs or applications.</li>
                <li>Keep your camera and microphone active.</li>
                <li>Type or speak clear, descriptive answers.</li>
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
          <div
            className={`inline-flex items-center gap-2 px-3 py-1 rounded-full text-xs font-medium mb-6 ${
              isApproved ? "bg-success/15 text-success" : "bg-accent text-accent-foreground"
            }`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full animate-pulse ${
                isApproved ? "bg-success" : "bg-primary"
              }`}
            />
            {isApproved ? "Approved" : lobbyStatus === "waiting" ? "Waiting room" : lobbyStatus}
          </div>
          <h2 className="font-display text-3xl font-semibold tracking-tight">{queueTest.title}</h2>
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
                  {aheadOfMe === 0 && myPos !== null ? "You're up" : `#${myPos ?? 0}`}
                </div>
                <p className="mt-3 text-sm text-muted-foreground">
                  {activeStudentName
                    ? `${activeStudentName} is taking the viva now.`
                    : aheadOfMe === 0
                      ? "Awaiting faculty approval."
                      : `${aheadOfMe} student${aheadOfMe === 1 ? "" : "s"} ahead of you.`}
                </p>
              </>
            )}
          </div>

          <div className="mt-10 grid grid-cols-3 gap-3 text-xs text-muted-foreground">
            <Tip label="Mic ready" />
            <Tip label="Camera ready" />
            <Tip label="Fullscreen on start" />
          </div>

          {isApproved && (
            <div className="mt-8 space-y-6">
              <div className="space-y-3 text-left max-w-sm mx-auto">
                <SecurityCheckbox
                  label="Camera Permission"
                  checked={checks.camera}
                  onAction={requestPermissions}
                  actionLabel="Grant"
                  showAction={!checks.camera}
                />
                <SecurityCheckbox
                  label="Microphone Permission"
                  checked={checks.mic}
                  onAction={requestPermissions}
                  actionLabel="Grant"
                  showAction={!checks.mic}
                />
                <SecurityCheckbox
                  label="Fullscreen Mode"
                  checked={checks.fullscreen}
                  onAction={toggleFullscreen}
                  actionLabel={checks.fullscreen ? "Exit" : "Go Fullscreen"}
                  showAction={!checks.fullscreen}
                />
              </div>

              {!countdownActive && (
                <button
                  onClick={() => void beginPreTest()}
                  disabled={
                    permState === "checking" ||
                    starting ||
                    !checks.camera ||
                    !checks.mic ||
                    !checks.fullscreen
                  }
                  className="w-full text-sm font-semibold px-5 py-3 rounded-xl bg-foreground text-primary-foreground hover:opacity-90 disabled:opacity-50"
                >
                  {permState === "checking" ? "Checking permissions…" : "Start Test"}
                </button>
              )}

              {permState === "denied" && permError && (
                <div className="rounded-xl border border-destructive/40 bg-destructive/10 text-destructive px-4 py-3 text-xs text-left">
                  <div className="font-semibold mb-1">Permission required</div>
                  <p>{permError}</p>
                  <button
                    onClick={() => void requestPermissions()}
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
                  <h2 className="font-display text-xl font-semibold tracking-tight">{t.title}</h2>
                  {t.description && (
                    <p className="text-sm text-muted-foreground mt-1 max-w-md">{t.description}</p>
                  )}
                  <div className="mt-3 flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
                    <span>{t.questions_per_student} viva questions</span>
                    <span>{t.duration_minutes} min</span>
                    <span>Pool of {t.pool_size}</span>
                  </div>
                </div>
                <button
                  onClick={() => joinQueue(t)}
                  className="text-sm font-medium px-5 py-2.5 rounded-xl bg-foreground text-primary-foreground hover:opacity-90"
                >
                  Join queue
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
      <div className="max-w-3xl mx-auto py-8">
        <div className="text-center mb-8">
          <motion.div
            initial={{ scale: 0.9, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            transition={{ type: "spring", bounce: 0.3 }}
            className="mx-auto h-20 w-20 rounded-full bg-success/15 text-success flex items-center justify-center mb-6"
          >
            <svg width="36" height="36" viewBox="0 0 24 24" fill="none">
              <path
                d="M5 12l5 5L20 7"
                stroke="currentColor"
                strokeWidth="3"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </motion.div>
          <h2 className="font-display text-3xl font-semibold tracking-tight">
            Test submitted successfully
          </h2>
          <p className="mt-2 text-muted-foreground">
            Your answers have been recorded and are being evaluated. Results will be available once
            your faculty reviews and publishes them.
          </p>
          <div className="mt-8 max-w-md mx-auto">
            <div className="rounded-2xl bg-background border border-border p-8">
              <div className="mx-auto h-12 w-12 rounded-full bg-warning/15 text-warning-foreground flex items-center justify-center mb-4">
                <svg width="24" height="24" viewBox="0 0 24 24" fill="none">
                  <path
                    d="M12 6v6l4 2"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                  <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="2" />
                </svg>
              </div>
              <div className="text-xs uppercase tracking-widest text-muted-foreground mb-1">
                Status
              </div>
              <div className="font-display text-xl font-semibold tracking-tight">
                Pending Faculty Review
              </div>
              <p className="mt-2 text-xs text-muted-foreground">
                Your faculty will review the AI evaluation and publish the final marks. Check back
                later.
              </p>
            </div>
          </div>
        </div>
        <button
          onClick={() => {
            setAttempt(null);
            setSubmittedSummary(null);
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
            <path
              d="M5 11V7a7 7 0 0114 0v4M5 11h14v10H5z"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </div>
        <h2 className="font-display text-3xl font-semibold tracking-tight">Attempt locked</h2>
        <p className="mt-2 text-muted-foreground">
          Your faculty denied the resume request. Please contact them.
        </p>
        <button
          onClick={() => setAttempt(null)}
          className="mt-8 text-sm font-medium px-4 py-2.5 rounded-xl bg-background border border-border"
        >
          Back to tests
        </button>
      </div>
    );
  }

  // Active viva — descriptive layout
  const currentQ = attempt.questions[idx];
  const answeredCount = attempt.questions.filter((q) => q.answer.trim().length > 0).length;
  const isLast = idx + 1 >= attempt.questions.length;
  const interim = listening ? interimRef.current : "";

  return (
    <div className="fixed inset-0 bg-hero z-40 overflow-y-auto">
      <div className="absolute inset-0 grid-pattern pointer-events-none" />

      {/* Top bar */}
      <div className="relative px-6 py-3 flex items-center justify-between border-b border-border bg-background/90 backdrop-blur-md sticky top-0 z-10">
        <div className="flex items-center gap-4 min-w-0">
          <div className="font-display font-semibold truncate">{attempt.title}</div>
          <span className="text-xs text-muted-foreground">
            Q {idx + 1} / {attempt.questions.length}
          </span>
          <span className="text-xs text-muted-foreground hidden sm:inline">
            Answered {answeredCount}
          </span>
        </div>
        <div className="flex items-center gap-4">
          <div
            className={`text-sm font-mono tabular-nums px-3 py-1 rounded-md transition-colors duration-300 ${
              secondsLeft <= 10
                ? "bg-destructive/20 text-destructive animate-pulse border border-destructive/50"
                : "bg-secondary"
            }`}
          >
            {fmt(secondsLeft)}
          </div>
          <span className="h-2 w-2 rounded-full bg-destructive animate-pulse" />
          <span className="text-xs text-muted-foreground">REC</span>
          <button
            onClick={() => void submitAttempt(false)}
            disabled={submitting}
            className="text-xs font-semibold px-4 py-2 rounded-lg bg-foreground text-primary-foreground hover:opacity-90 disabled:opacity-60"
          >
            {submitting ? "Submitting…" : "Submit test"}
          </button>
        </div>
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
              <h3 className="font-display text-2xl font-semibold">Viva paused</h3>
              <p className="mt-2 text-sm text-muted-foreground">
                A violation was detected. Awaiting faculty approval to resume.
              </p>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Two-panel layout */}
      <div className="relative max-w-7xl mx-auto px-4 sm:px-6 py-6 grid lg:grid-cols-[1fr_280px] gap-6">
        {/* LEFT: question + answer */}
        <div className="rounded-3xl bg-background border border-border p-6 sm:p-8 shadow-elevated min-w-0">
          {currentQ ? (
            <motion.div
              key={currentQ.id}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
            >
              <div className="flex items-center justify-between gap-3 mb-4 flex-wrap">
                <div className="flex items-center gap-2 text-xs">
                  <span className="px-2.5 py-1 rounded-full bg-primary/10 text-primary font-semibold">
                    Question {idx + 1}
                  </span>
                  {currentQ.topic && (
                    <span className="px-2.5 py-1 rounded-full bg-secondary text-foreground/80">
                      {currentQ.topic}
                    </span>
                  )}
                  {currentQ.difficulty && (
                    <span
                      className={`px-2.5 py-1 rounded-full font-medium ${
                        currentQ.difficulty === "hard"
                          ? "bg-destructive/10 text-destructive"
                          : currentQ.difficulty === "medium"
                            ? "bg-warning/15 text-warning-foreground"
                            : "bg-success/10 text-success"
                      }`}
                    >
                      {currentQ.difficulty}
                    </span>
                  )}
                </div>
                <div className="text-xs text-muted-foreground">{currentQ.max_marks} marks</div>
              </div>

              <h2 className="font-display text-xl md:text-2xl font-semibold tracking-tight leading-snug">
                {currentQ.prompt}
              </h2>

              {/* Answer textarea */}
              <div className="mt-6">
                <div className="flex items-center justify-between mb-2">
                  <label className="text-xs font-medium text-muted-foreground">Your answer</label>
                  <div className="text-xs text-muted-foreground">
                    {currentQ.answer.trim().length} chars
                  </div>
                </div>
                <textarea
                  value={currentQ.answer}
                  onChange={(e) => setCurrentAnswer(e.target.value)}
                  placeholder="Type your answer here. You can also tap the microphone below to dictate."
                  className="w-full min-h-[260px] rounded-2xl bg-surface border border-border p-4 text-sm leading-relaxed focus:outline-none focus:border-ring focus:ring-4 focus:ring-ring/10 resize-y"
                />
                {listening && interim && (
                  <div className="mt-2 text-xs text-muted-foreground italic">
                    Listening… {interim}
                  </div>
                )}
              </div>

              {/* Action row */}
              <div className="mt-6 flex flex-wrap items-center gap-2">
                <button
                  onClick={listening ? stopListening : startListening}
                  className={`inline-flex items-center gap-2 text-sm font-medium px-4 py-2 rounded-xl transition-colors ${
                    listening
                      ? "bg-destructive/10 text-destructive hover:bg-destructive/20"
                      : "bg-primary text-primary-foreground hover:opacity-90"
                  }`}
                >
                  {listening ? "Stop mic" : "Start mic"}
                </button>
                <button
                  onClick={toggleMark}
                  className={`text-sm font-medium px-4 py-2 rounded-xl border transition-colors ${
                    currentQ.marked
                      ? "border-warning bg-warning/15 text-warning-foreground"
                      : "border-border hover:border-foreground/30"
                  }`}
                >
                  {currentQ.marked ? "Unmark review" : "Mark for review"}
                </button>
                <button
                  onClick={clearCurrent}
                  className="text-sm font-medium px-4 py-2 rounded-xl border border-border hover:border-foreground/30"
                >
                  Clear response
                </button>
                <div className="ml-auto flex items-center gap-2">
                  <button
                    onClick={() => goTo(idx - 1)}
                    disabled={idx === 0}
                    className="text-sm font-medium px-4 py-2 rounded-xl border border-border hover:border-foreground/30 disabled:opacity-40"
                  >
                    Previous
                  </button>
                  {isLast ? (
                    <button
                      onClick={() => void submitAttempt(false)}
                      disabled={submitting}
                      className="text-sm font-semibold px-5 py-2 rounded-xl bg-foreground text-primary-foreground hover:opacity-90 disabled:opacity-60"
                    >
                      {submitting ? "Submitting…" : "Submit test"}
                    </button>
                  ) : (
                    <button
                      onClick={() => goTo(idx + 1)}
                      className="text-sm font-semibold px-5 py-2 rounded-xl bg-foreground text-primary-foreground hover:opacity-90"
                    >
                      Save &amp; Next
                    </button>
                  )}
                </div>
              </div>
            </motion.div>
          ) : (
            <div className="text-center text-sm text-muted-foreground py-12">
              No question loaded.
            </div>
          )}

          <p className="mt-6 text-center text-xs text-muted-foreground">
            Stay in fullscreen. Switching tabs or windows pauses your viva.
          </p>
        </div>

        {/* RIGHT: navigator */}
        <aside className="lg:sticky lg:top-20 self-start space-y-4">
          <div className="rounded-2xl bg-background border border-border p-5">
            <div className="flex items-center justify-between mb-3">
              <h3 className="font-semibold text-sm">Question navigator</h3>
              <span className="text-xs text-muted-foreground">
                {answeredCount}/{attempt.questions.length}
              </span>
            </div>
            <div className="grid grid-cols-5 gap-2">
              {attempt.questions.map((q, i) => {
                const answered = q.answer.trim().length > 0;
                const isCurrent = i === idx;
                const baseClass = isCurrent
                  ? "ring-2 ring-primary ring-offset-2 ring-offset-background"
                  : "";
                const tone = q.marked
                  ? "bg-warning/15 text-warning-foreground border-warning"
                  : answered
                    ? "bg-success/15 text-success border-success/40"
                    : "bg-secondary text-muted-foreground border-border";
                return (
                  <button
                    key={q.id}
                    onClick={() => goTo(i)}
                    className={`h-9 w-9 rounded-full text-xs font-semibold border transition-colors ${tone} ${baseClass}`}
                    title={`Question ${i + 1}${q.marked ? " (marked)" : answered ? " (answered)" : ""}`}
                  >
                    {i + 1}
                  </button>
                );
              })}
            </div>
            <div className="mt-4 grid grid-cols-3 gap-2 text-[10px] text-muted-foreground">
              <Legend tone="bg-success/15 border-success/40" label="Answered" />
              <Legend tone="bg-warning/15 border-warning" label="Marked" />
              <Legend tone="bg-secondary border-border" label="Unseen" />
            </div>
          </div>

          <div className="rounded-2xl bg-background border border-border overflow-hidden">
            <div className="px-4 py-2 text-xs font-medium border-b border-border">You</div>
            <div className="relative aspect-video bg-black">
              <video ref={videoRef} muted playsInline className="w-full h-full object-cover" />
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
            <div className="px-3 py-2 text-[10px] text-muted-foreground flex items-center justify-between">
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
                {connState === "online"
                  ? "AI proctor"
                  : connState === "offline"
                    ? "Offline"
                    : "Reconnecting"}
              </span>
              <span className="tabular-nums">
                <span className={phoneStrikes > 0 ? "text-destructive font-medium" : ""}>
                  Phone {phoneStrikes}
                </span>
                <span className="mx-1">·</span>
                <span className={multiStrikes > 0 ? "text-destructive font-medium" : ""}>
                  People {multiStrikes}
                </span>
              </span>
            </div>
          </div>
        </aside>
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

function Tip({ label }: { label: string }) {
  return (
    <div className="rounded-xl bg-surface border border-border p-3">
      <div className="text-xs font-medium">{label}</div>
    </div>
  );
}

function Legend({ tone, label }: { tone: string; label: string }) {
  return (
    <div className="flex items-center gap-1.5">
      <span className={`h-3 w-3 rounded-full border ${tone}`} />
      <span>{label}</span>
    </div>
  );
}

function SecurityCheckbox({
  label,
  checked,
  onAction,
  actionLabel,
  showAction,
}: {
  label: string;
  checked: boolean;
  onAction: () => void;
  actionLabel: string;
  showAction: boolean;
}) {
  return (
    <motion.div
      layout
      initial={{ opacity: 0, x: -10 }}
      animate={{ opacity: 1, x: 0 }}
      className={`flex items-center justify-between gap-4 p-4 rounded-2xl border transition-all duration-300 ${
        checked
          ? "border-success/30 bg-success/5 shadow-sm"
          : "border-border bg-background hover:border-foreground/20 shadow-soft"
      }`}
    >
      <div className="flex items-center gap-3">
        <div
          className={`h-6 w-6 rounded-full border-2 flex items-center justify-center transition-all duration-500 ${
            checked
              ? "bg-success border-success text-success-foreground scale-110 shadow-lg shadow-success/20"
              : "border-muted-foreground/30 bg-background"
          }`}
        >
          {checked ? (
            <motion.svg
              initial={{ scale: 0 }}
              animate={{ scale: 1 }}
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
            >
              <path
                d="M5 12l5 5L20 7"
                stroke="currentColor"
                strokeWidth="4"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </motion.svg>
          ) : (
            <div className="h-1.5 w-1.5 rounded-full bg-muted-foreground/20" />
          )}
        </div>
        <span
          className={`text-sm font-semibold transition-colors ${
            checked ? "text-foreground" : "text-muted-foreground"
          }`}
        >
          {label}
        </span>
      </div>
      {showAction && (
        <button
          onClick={(e) => {
            e.stopPropagation();
            onAction();
          }}
          className="text-[11px] font-bold uppercase tracking-widest px-4 py-2 rounded-xl bg-foreground text-primary-foreground hover:scale-105 active:scale-95 transition-transform"
        >
          {actionLabel}
        </button>
      )}
    </motion.div>
  );
}
