import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Cloud,
  Copy,
  Download,
  Eye,
  FileSpreadsheet,
  FileText,
  FolderPlus,
  Plus,
  Save,
  Search,
  Sparkles,
  Trash2,
  Upload,
  XCircle,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import {
  MatchQuestionSchema,
  type LocalQuestionPack,
  type MatchQuestionInput,
  type QuestionType,
} from '../../contracts/api';
import { NimbusApiClient } from '../../lib/api-client';
import {
  DRAFT_STORAGE_KEY,
  readStoredQuestionPacks,
  writeStoredQuestionPacks,
} from '../../lib/question-packs-store';
import {
  serializeQuestionsToCsv,
  serializeQuestionsToXlsx,
  stageQuestionFileImport,
  type StagedImportResult,
  type StagedRowDiagnostic,
} from '../../lib/spreadsheet';
import { Button } from '../ui/Button';
import { Input } from '../ui/Input';

export interface QuestionBankWorkspaceProps {
  readonly api?: NimbusApiClient | null;
  readonly initialPacks?: readonly LocalQuestionPack[];
  readonly initialCloudSynced?: boolean;
  readonly onPacksChanged?: (packs: readonly LocalQuestionPack[]) => void;
  readonly onUsePackInMatch?: (pack: LocalQuestionPack) => void;
}

const OPTION_LETTERS = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'] as const;

function makeId(): string {
  return crypto.randomUUID().replaceAll('-', '').slice(0, 14);
}

function createBlankQuestion(orderIndex: number): MatchQuestionInput {
  return {
    questionId: `q_${makeId().slice(0, 10)}`,
    orderIndex,
    questionType: 'MULTIPLE_CHOICE',
    subject: '',
    topic: '',
    chapter: '',
    prompt: '',
    options: [
      { optionId: 'a', label: '' },
      { optionId: 'b', label: '' },
      { optionId: 'c', label: '' },
      { optionId: 'd', label: '' },
    ],
    correctOptionId: 'a',
    explanation: '',
    timeLimitSec: 60,
    basePoints: 500,
  };
}

function isQuestionEntryValid(q: MatchQuestionInput): boolean {
  const res = MatchQuestionSchema.safeParse(q);
  if (!res.success) return false;
  if ((q.questionType ?? 'MULTIPLE_CHOICE') === 'EXACT_MATCH') {
    const accepted = q.acceptedAnswers && q.acceptedAnswers.length > 0 ? q.acceptedAnswers : [q.correctOptionId];
    return accepted.some((a) => a.trim().length > 0);
  }
  return q.options.some((o) => o.optionId === q.correctOptionId);
}

function readDraft(): {
  title: string;
  topic: string;
  questions: MatchQuestionInput[];
} | null {
  try {
    const raw = window.localStorage.getItem(DRAFT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (
      !parsed ||
      typeof parsed.title !== 'string' ||
      typeof parsed.topic !== 'string' ||
      !Array.isArray(parsed.questions) ||
      parsed.questions.length < 1 ||
      parsed.questions.length > 500
    ) {
      return null;
    }
    return parsed as { title: string; topic: string; questions: MatchQuestionInput[] };
  } catch {
    return null;
  }
}

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

function slugify(value: string): string {
  return (
    value
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9-_]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'nimbus-question-pack'
  );
}

export function QuestionBankWorkspace({
  api: providedApi,
  initialPacks,
  initialCloudSynced = false,
  onPacksChanged,
  onUsePackInMatch,
}: QuestionBankWorkspaceProps) {
  const apiClient = useMemo(
    () => providedApi ?? new NimbusApiClient(),
    [providedApi],
  );

  const [packs, setPacks] = useState<LocalQuestionPack[]>(() => readStoredQuestionPacks());
  const [cloudSynced, setCloudSynced] = useState(false);
  const [serverPackIds, setServerPackIds] = useState<ReadonlySet<string>>(() => new Set());
  const [confirmDeletePackId, setConfirmDeletePackId] = useState<string | null>(null);
  const [confirmDeleteAllPacks, setConfirmDeleteAllPacks] = useState(false);
  const [deleteAllBusy, setDeleteAllBusy] = useState(false);
  const initialDraft = useRef(readDraft()).current;

  const [activePackId, setActivePackId] = useState<string | null>(() => packs[0]?.packId ?? null);
  const [title, setTitle] = useState<string>(
    () => packs[0]?.title ?? initialDraft?.title ?? 'Untitled Question Pack',
  );
  const [topic, setTopic] = useState<string>(
    () => packs[0]?.topic ?? initialDraft?.topic ?? 'General',
  );
  const [blockSubject, setBlockSubject] = useState<string>(
    () => packs[0]?.questions[0]?.subject ?? initialDraft?.questions[0]?.subject ?? '',
  );
  const [blockChapter, setBlockChapter] = useState<string>(
    () => packs[0]?.questions[0]?.chapter ?? initialDraft?.questions[0]?.chapter ?? '',
  );
  const [questions, setQuestions] = useState<MatchQuestionInput[]>(() =>
    packs[0]
      ? packs[0].questions.map((q) => ({ ...q, options: q.options.map((o) => ({ ...o })) }))
      : initialDraft?.questions ?? [createBlankQuestion(0)],
  );

  const [subView, setSubView] = useState<'editor' | 'import' | 'preview'>('editor');
  const [packQuery, setPackQuery] = useState('');
  const [packTopicFilter, setPackTopicFilter] = useState('ALL');
  const [packCountFilter, setPackCountFilter] = useState<'ALL' | '1-5' | '6-15' | '16+'>('ALL');
  const [questionQuery, setQuestionQuery] = useState('');
  const [questionSubjectFilter, setQuestionSubjectFilter] = useState('ALL');
  const [questionTopicFilter, setQuestionTopicFilter] = useState('ALL');
  const [questionChapterFilter, setQuestionChapterFilter] = useState('ALL');
  const [questionTypeFilter, setQuestionTypeFilter] = useState<'ALL' | QuestionType>('ALL');
  const [timeFilter, setTimeFilter] = useState<'ALL' | '60' | '120' | 'CUSTOM'>('ALL');
  const [previewIndex, setPreviewIndex] = useState(0);
  const [previewRevealAnswer, setPreviewRevealAnswer] = useState(true);

  const [stagedImport, setStagedImport] = useState<StagedImportResult | null>(null);
  const [importError, setImportError] = useState('');
  const [importBusy, setImportBusy] = useState(false);
  const [includeDuplicates, setIncludeDuplicates] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [editingStageRow, setEditingStageRow] = useState<number | null>(null);
  const [stageEditPrompt, setStageEditPrompt] = useState('');
  const [stageEditOptA, setStageEditOptA] = useState('Option A');
  const [stageEditOptB, setStageEditOptB] = useState('Option B');
  const [stageEditOptC, setStageEditOptC] = useState('Option C');
  const [stageEditOptD, setStageEditOptD] = useState('Option D');
  const [stageEditCorrect, setStageEditCorrect] = useState('a');
  const [stageEditTimeSec, setStageEditTimeSec] = useState('60');
  const [stageEditPoints, setStageEditPoints] = useState('500');

  const [selectedQuestionIds, setSelectedQuestionIds] = useState<string[]>([]);
  const [questionPage, setQuestionPage] = useState(1);
  const QUESTIONS_PER_PAGE = 15;

  const [validationErrors, setValidationErrors] = useState<string[]>([]);
  const [notice, setNotice] = useState('');

  // Universal Copy-Ready AI Prompt state
  const [aiCopied, setAiCopied] = useState(false);

  const universalAiPrompt = [
    'Generate original competition-grade questions for RGUKT Ongole NIMBUS in strict JSON.',
    'Fill in these details before sending to your AI tool:',
    '- Subject: <e.g. Computer Science>',
    '- Topic: <e.g. Operating Systems>',
    '- Chapter: <e.g. Process Scheduling>',
    '- Number of questions: <e.g. 20>',
    '- Question type: MULTIPLE_CHOICE (4 options a-d) or EXACT_MATCH (short blank)',
    '- Default timer per question (seconds): <e.g. 60>',
    '- Base marks per question: <e.g. 500>',
    '',
    'Rules:',
    '1. Return ONLY raw valid JSON matching the exact schema below (no markdown outside JSON).',
    '2. questionId must match ^[a-zA-Z0-9_-]{4,64}$ (unique per question, e.g. q_001).',
    '3. For MULTIPLE_CHOICE: provide options a, b, c, d and correctOptionId ("a" | "b" | "c" | "d").',
    '4. For EXACT_MATCH: set options: [], correctOptionId to primary answer, and acceptedAnswers array.',
    '',
    '{',
    '  "title": "<Subject> - <Topic> Pack",',
    '  "topic": "<Topic>",',
    '  "questions": [',
    '    {',
    '      "questionId": "q_001",',
    '      "orderIndex": 0,',
    '      "questionType": "MULTIPLE_CHOICE",',
    '      "subject": "<Subject>",',
    '      "topic": "<Topic>",',
    '      "chapter": "<Chapter>",',
    '      "prompt": "Question text here",',
    '      "options": [',
    '        { "optionId": "a", "label": "Option A" },',
    '        { "optionId": "b", "label": "Option B" },',
    '        { "optionId": "c", "label": "Option C" },',
    '        { "optionId": "d", "label": "Option D" }',
    '      ],',
    '      "correctOptionId": "a",',
    '      "explanation": "Concise answer rationale",',
    '      "timeLimitSec": 60,',
    '      "basePoints": 500',
    '    }',
    '  ]',
    '}',
  ].join('\n');

  function openStageRowEditor(row: StagedRowDiagnostic): void {
    setEditingStageRow(row.rowNumber);
    setStageEditPrompt(row.question?.prompt ?? row.rawPreview ?? '');
    setStageEditOptA(row.question?.options[0]?.label ?? 'Option A');
    setStageEditOptB(row.question?.options[1]?.label ?? 'Option B');
    setStageEditOptC(row.question?.options[2]?.label ?? 'Option C');
    setStageEditOptD(row.question?.options[3]?.label ?? 'Option D');
    setStageEditCorrect(row.question?.correctOptionId ?? 'a');
    setStageEditTimeSec(String(row.question?.timeLimitSec ?? 60));
    setStageEditPoints(String(row.question?.basePoints ?? 500));
  }

  function saveStageRowEdit(rowNumber: number): void {
    if (!stagedImport) return;
    const candidate = MatchQuestionSchema.safeParse({
      questionId: `fix_${rowNumber}_${makeId()}`,
      orderIndex: rowNumber - 1,
      questionType: 'MULTIPLE_CHOICE',
      subject: title.trim() || undefined,
      topic: topic.trim() || undefined,
      prompt: stageEditPrompt.trim(),
      options: [
        { optionId: 'a', label: stageEditOptA.trim() },
        { optionId: 'b', label: stageEditOptB.trim() },
        { optionId: 'c', label: stageEditOptC.trim() },
        { optionId: 'd', label: stageEditOptD.trim() },
      ],
      correctOptionId: stageEditCorrect,
      explanation: '',
      timeLimitSec: Math.max(5, Math.min(3600, Number.parseInt(stageEditTimeSec, 10) || 60)),
      basePoints: Math.max(1, Math.min(100_000, Number.parseInt(stageEditPoints, 10) || 500)),
    });
    if (!candidate.success) {
      setImportError(candidate.error.issues[0]?.message ?? 'Fix prompt and all 4 options before saving.');
      return;
    }
    const fixedQ = candidate.data;
    const nextRows: StagedRowDiagnostic[] = stagedImport.rows.map((r) =>
      r.rowNumber === rowNumber
        ? { rowNumber, status: 'valid', question: fixedQ, errors: [], rawPreview: fixedQ.prompt.slice(0, 90) }
        : r,
    );
    setStagedImport({
      ...stagedImport,
      rows: nextRows,
      validQuestions: nextRows
        .filter((r) => r.status === 'valid' && r.question)
        .map((r) => r.question as MatchQuestionInput),
      duplicateRows: nextRows.filter((r) => r.status === 'duplicate'),
      invalidRows: nextRows.filter((r) => r.status === 'invalid'),
    });
    setImportError('');
    setEditingStageRow(null);
  }

  const fileInputRef = useRef<HTMLInputElement>(null);

  // Sync saved question packs with QuestionBank Durable Object only when not supplied via dashboard bootstrap
  useEffect(() => {
    if (initialCloudSynced && initialPacks) {
      setCloudSynced(true);
      setServerPackIds(new Set(initialPacks.map((p) => p.packId)));
      if (initialPacks.length > 0) {
        setPacks((prev) => (prev.length >= initialPacks.length ? prev : [...initialPacks]));
      }
      return;
    }
    if (!apiClient) {
      setCloudSynced(false);
      return;
    }
    let cancelled = false;
    void apiClient
      .listQuestionPacks()
      .then((res) => {
        if (cancelled) return;
        setCloudSynced(true);
        setServerPackIds(new Set(res.packs.map((p) => p.packId)));
        if (res.packs.length > 0) {
          const byId = new Map<string, LocalQuestionPack>();
          for (const p of res.packs) byId.set(p.packId, p);
          for (const local of readStoredQuestionPacks()) {
            if (!byId.has(local.packId)) byId.set(local.packId, local);
          }
          const merged = [...byId.values()].sort((a, b) =>
            b.updatedAtIso.localeCompare(a.updatedAtIso),
          );
          setPacks(merged);
          writeStoredQuestionPacks(merged);
          onPacksChanged?.(merged);
        }
      })
      .catch(() => {
        if (!cancelled) setCloudSynced(false);
      });
    return () => {
      cancelled = true;
    };
  }, [apiClient, initialCloudSynced, initialPacks, onPacksChanged]);

  useEffect(() => {
    try {
      window.localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify({ title, topic, questions }));
    } catch {
      // Ignore storage quota errors during draft auto-save.
    }
  }, [title, topic, questions]);

  const activePack = useMemo(
    () => packs.find((p) => p.packId === activePackId) ?? null,
    [packs, activePackId],
  );

  const packTopicCounts = useMemo(() => {
    const counts = new Map<string, { packs: number; questions: number }>();
    for (const p of packs) {
      const key = p.topic.trim() || 'General';
      const entry = counts.get(key) ?? { packs: 0, questions: 0 };
      entry.packs += 1;
      entry.questions += p.questions.length;
      counts.set(key, entry);
    }
    return [...counts.entries()].sort((a, b) => b[1].questions - a[1].questions);
  }, [packs]);

  const filteredPacks = useMemo(() => {
    const q = packQuery.trim().toLowerCase();
    return packs.filter((p) => {
      if (packTopicFilter !== 'ALL' && (p.topic.trim() || 'General') !== packTopicFilter) {
        return false;
      }
      if (packCountFilter === '1-5' && p.questions.length > 5) return false;
      if (packCountFilter === '6-15' && (p.questions.length < 6 || p.questions.length > 15)) {
        return false;
      }
      if (packCountFilter === '16+' && p.questions.length < 16) return false;
      if (!q) return true;
      return p.title.toLowerCase().includes(q) || p.topic.toLowerCase().includes(q);
    });
  }, [packs, packQuery, packTopicFilter, packCountFilter]);

  const validQuestionCount = useMemo(
    () => questions.filter((q) => isQuestionEntryValid(q)).length,
    [questions],
  );

  const activePackSubjectCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const q of questions) {
      const s = q.subject?.trim();
      if (s) counts.set(s, (counts.get(s) ?? 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1]);
  }, [questions]);

  const activePackTopicCounts = useMemo(() => {
    const counts = new Map<string, number>();
    const fallbackTopic = topic.trim() || 'General';
    for (const q of questions) {
      const t = q.topic?.trim() || fallbackTopic;
      counts.set(t, (counts.get(t) ?? 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1]);
  }, [questions, topic]);

  const activePackChapterCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const q of questions) {
      const c = q.chapter?.trim();
      if (c) counts.set(c, (counts.get(c) ?? 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1]);
  }, [questions]);

  const questionTypeCounts = useMemo(() => {
    let mcq = 0;
    let exact = 0;
    for (const q of questions) {
      if ((q.questionType ?? 'MULTIPLE_CHOICE') === 'EXACT_MATCH') exact += 1;
      else mcq += 1;
    }
    return { mcq, exact };
  }, [questions]);

  const timerCounts = useMemo(() => {
    let t60 = 0;
    let t120 = 0;
    let tCustom = 0;
    for (const q of questions) {
      if (q.timeLimitSec === 60) t60 += 1;
      else if (q.timeLimitSec === 120) t120 += 1;
      else tCustom += 1;
    }
    return { t60, t120, tCustom };
  }, [questions]);

  const filteredQuestionEntries = useMemo(() => {
    const qLower = questionQuery.trim().toLowerCase();
    const fallbackTopic = topic.trim() || 'General';
    return questions
      .map((item, originalIndex) => ({ item, originalIndex }))
      .filter(({ item }) => {
        if (timeFilter === '60' && item.timeLimitSec !== 60) return false;
        if (timeFilter === '120' && item.timeLimitSec !== 120) return false;
        if (timeFilter === 'CUSTOM' && (item.timeLimitSec === 60 || item.timeLimitSec === 120)) {
          return false;
        }
        const itemType = item.questionType ?? 'MULTIPLE_CHOICE';
        if (questionTypeFilter !== 'ALL' && itemType !== questionTypeFilter) return false;
        const itemSubject = item.subject?.trim() || '';
        if (questionSubjectFilter !== 'ALL' && itemSubject !== questionSubjectFilter) return false;
        const itemChapter = item.chapter?.trim() || '';
        if (questionChapterFilter !== 'ALL' && itemChapter !== questionChapterFilter) return false;
        const itemTopic = item.topic?.trim() || fallbackTopic;
        if (questionTopicFilter !== 'ALL' && itemTopic !== questionTopicFilter) {
          return false;
        }
        if (!qLower) return true;
        return (
          item.prompt.toLowerCase().includes(qLower) ||
          item.questionId.toLowerCase().includes(qLower) ||
          itemSubject.toLowerCase().includes(qLower) ||
          itemTopic.toLowerCase().includes(qLower) ||
          itemChapter.toLowerCase().includes(qLower) ||
          item.options.some((o) => o.label.toLowerCase().includes(qLower))
        );
      });
  }, [
    questions,
    questionQuery,
    questionSubjectFilter,
    questionTopicFilter,
    questionChapterFilter,
    questionTypeFilter,
    timeFilter,
    topic,
  ]);

  function persistPacks(next: LocalQuestionPack[]): void {
    setPacks(next);
    writeStoredQuestionPacks(next);
    onPacksChanged?.(next);
  }

  function selectPack(pack: LocalQuestionPack): void {
    setActivePackId(pack.packId);
    setTitle(pack.title);
    setTopic(pack.topic);
    setQuestions(pack.questions.map((q) => ({ ...q, options: q.options.map((o) => ({ ...o })) })));
    setValidationErrors([]);
    setNotice('');
    setPreviewIndex(0);
    setSubView('editor');
  }

  function createNewPack(): void {
    setActivePackId(null);
    setTitle('Untitled Question Pack');
    setTopic('General');
    setQuestions([createBlankQuestion(0)]);
    setValidationErrors([]);
    setNotice('Created a fresh draft pack. Add questions and click Save Pack.');
    setSubView('editor');
  }

  function duplicatePack(pack: LocalQuestionPack): void {
    const copy: LocalQuestionPack = {
      packId: `pack_${makeId()}`,
      title: `${pack.title} (Copy)`,
      topic: pack.topic,
      updatedAtIso: new Date().toISOString(),
      questions: pack.questions.map((q, idx) => ({
        ...q,
        questionId: `q_${makeId().slice(0, 10)}`,
        orderIndex: idx,
        options: q.options.map((o) => ({ ...o })),
      })),
    };
    const next = [copy, ...packs];
    persistPacks(next);
    selectPack(copy);
    void apiClient
      .upsertQuestionPack(copy)
      .then(() => {
        setServerPackIds((prev) => new Set([...prev, copy.packId]));
      })
      .catch(() => undefined);
    setNotice(`Duplicated "${pack.title}" into a new saved pack.`);
  }

  async function deletePack(packId: string): Promise<void> {
    // Persist the deletion remotely before changing local state. A failed request must
    // not leave the UI claiming that a server-backed pack was deleted.
    if (apiClient && serverPackIds.has(packId)) {
      try {
        await apiClient.deleteQuestionPack(packId);
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Unknown server error';
        setNotice(`Could not delete question pack: ${message}`);
        return;
      }
    }

    setConfirmDeletePackId(null);
    setServerPackIds((prev) => {
      const nextSet = new Set(prev);
      nextSet.delete(packId);
      return nextSet;
    });
    const next = packs.filter((p) => p.packId !== packId);
    persistPacks(next);
    if (activePackId === packId) {
      if (next[0]) {
        selectPack(next[0]);
      } else {
        createNewPack();
      }
    }
    setNotice('Deleted question pack from Question Bank.');
  }

  async function deleteAllPacks(): Promise<void> {
    setDeleteAllBusy(true);
    setNotice('');
    try {
      if (apiClient && cloudSynced) {
        await apiClient.deleteAllQuestionPacks();
      }
      setConfirmDeleteAllPacks(false);
      setServerPackIds(new Set());
      persistPacks([]);
      createNewPack();
      setNotice('Deleted all Question Packs from Question Bank safely.');
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown server error';
      setNotice(`Could not delete all question packs: ${message}`);
    } finally {
      setDeleteAllBusy(false);
    }
  }

  function updateQuestion(index: number, patch: Partial<MatchQuestionInput>): void {
    setQuestions((current) =>
      current.map((item, i) => (i === index ? { ...item, ...patch } : item)),
    );
  }

  function updateOption(questionIndex: number, optionIndex: number, label: string): void {
    setQuestions((current) =>
      current.map((item, i) =>
        i === questionIndex
          ? {
              ...item,
              options: item.options.map((opt, j) => (j === optionIndex ? { ...opt, label } : opt)),
            }
          : item,
      ),
    );
  }

  function addOption(questionIndex: number): void {
    setQuestions((current) =>
      current.map((item, i) => {
        if (i !== questionIndex || item.options.length >= 8) return item;
        const used = new Set(item.options.map((o) => o.optionId));
        const nextKey = OPTION_LETTERS.find((letter) => !used.has(letter));
        if (!nextKey) return item;
        return {
          ...item,
          options: [...item.options, { optionId: nextKey, label: '' }],
        };
      }),
    );
  }

  function removeOption(questionIndex: number, optionIndex: number): void {
    setQuestions((current) =>
      current.map((item, i) => {
        if (i !== questionIndex || item.options.length <= 2) return item;
        const removed = item.options[optionIndex];
        const nextOptions = item.options.filter((_, j) => j !== optionIndex);
        return {
          ...item,
          options: nextOptions,
          correctOptionId:
            item.correctOptionId === removed?.optionId
              ? nextOptions[0]?.optionId ?? 'a'
              : item.correctOptionId,
        };
      }),
    );
  }

  function duplicateQuestion(index: number): void {
    if (questions.length >= 500) return;
    setQuestions((current) => {
      const source = current[index];
      if (!source) return current;
      const clone: MatchQuestionInput = {
        ...source,
        questionId: `q_${makeId().slice(0, 10)}`,
        options: source.options.map((o) => ({ ...o })),
      };
      const next = [...current];
      next.splice(index + 1, 0, clone);
      return next.map((q, idx) => ({ ...q, orderIndex: idx }));
    });
    setNotice(`Duplicated Question #${index + 1}.`);
  }

  function moveQuestion(index: number, delta: -1 | 1): void {
    const target = index + delta;
    if (target < 0 || target >= questions.length) return;
    setQuestions((current) => {
      const next = [...current];
      const [moved] = next.splice(index, 1);
      next.splice(target, 0, moved);
      return next.map((q, idx) => ({ ...q, orderIndex: idx }));
    });
  }

  function insertQuestionAfter(index: number): void {
    if (questions.length >= 500) return;
    setQuestions((current) => {
      const next = [...current];
      const blank = createBlankQuestion(index + 1);
      next.splice(index + 1, 0, {
        ...blank,
        ...(blockSubject.trim() ? { subject: blockSubject.trim() } : {}),
        ...(topic.trim() ? { topic: topic.trim() } : {}),
        ...(blockChapter.trim() ? { chapter: blockChapter.trim() } : {}),
      });
      return next.map((q, idx) => ({ ...q, orderIndex: idx }));
    });
  }

  function removeQuestion(index: number): void {
    if (questions.length <= 1) return;
    setQuestions((current) =>
      current.filter((_, i) => i !== index).map((q, idx) => ({ ...q, orderIndex: idx })),
    );
  }

  function validateAndSavePack(): LocalQuestionPack | null {
    const trimmedTitle = title.trim();
    const errors: string[] = [];
    if (!trimmedTitle) {
      errors.push('Pack title is required.');
    }

    const normalized = questions.map((q, index) => {
      const qType: QuestionType = q.questionType ?? 'MULTIPLE_CHOICE';
      const effectiveSubject = blockSubject.trim() || q.subject?.trim() || '';
      const effectiveTopic = topic.trim() || q.topic?.trim() || 'General';
      const effectiveChapter = blockChapter.trim() || q.chapter?.trim() || '';
      const acceptedAnswers =
        qType === 'EXACT_MATCH'
          ? (q.acceptedAnswers && q.acceptedAnswers.length > 0
              ? q.acceptedAnswers
              : [q.correctOptionId]
            )
              .map((a) => a.trim())
              .filter(Boolean)
          : undefined;
      return {
        ...q,
        orderIndex: index,
        questionType: qType,
        ...(effectiveSubject ? { subject: effectiveSubject } : {}),
        ...(effectiveTopic ? { topic: effectiveTopic } : {}),
        ...(effectiveChapter ? { chapter: effectiveChapter } : {}),
        questionId: q.questionId.trim(),
        prompt: q.prompt.trim(),
        explanation: q.explanation.trim(),
        options:
          qType === 'EXACT_MATCH'
            ? []
            : q.options.map((o) => ({
                optionId: o.optionId.trim(),
                label: o.label.trim(),
              })),
        correctOptionId:
          qType === 'EXACT_MATCH'
            ? (acceptedAnswers?.[0] ?? q.correctOptionId.trim())
            : q.correctOptionId.trim(),
        ...(acceptedAnswers ? { acceptedAnswers } : {}),
      };
    });

    const seenIds = new Set<string>();
    normalized.forEach((q, idx) => {
      const result = MatchQuestionSchema.safeParse(q);
      if (!result.success) {
        for (const issue of result.error.issues) {
          errors.push(`Question ${idx + 1}: ${issue.path.join('.') || 'field'} — ${issue.message}`);
        }
      } else {
        if (seenIds.has(q.questionId)) {
          errors.push(`Question ${idx + 1}: Duplicate questionId "${q.questionId}".`);
        }
        seenIds.add(q.questionId);
      }
    });

    setValidationErrors(errors);
    if (errors.length > 0) {
      setNotice('');
      return null;
    }

    const savedPack: LocalQuestionPack = {
      packId: activePackId ?? `pack_${makeId()}`,
      title: trimmedTitle,
      topic: topic.trim() || 'General',
      updatedAtIso: new Date().toISOString(),
      questions: normalized,
    };

    const next = [savedPack, ...packs.filter((p) => p.packId !== savedPack.packId)];
    persistPacks(next);
    setActivePackId(savedPack.packId);
    setQuestions(normalized);
    if (apiClient) {
      setNotice(`Saving "${savedPack.title}" (${normalized.length} validated questions) to Worker QuestionBank…`);
      void apiClient
        .upsertQuestionPack(savedPack)
        .then(() => {
          setCloudSynced(true);
          setServerPackIds((prev) => new Set([...prev, savedPack.packId]));
          setNotice(
            `Saved "${savedPack.title}" (${normalized.length} validated questions) to browser & Worker QuestionBank.`,
          );
        })
        .catch(() => {
          setNotice(
            `Saved "${savedPack.title}" (${normalized.length} validated questions) locally.`,
          );
        });
    } else {
      setNotice(`Saved "${savedPack.title}" (${normalized.length} validated questions).`);
    }
    return savedPack;
  }

  function exportJson(): void {
    const payload = {
      format: 'NIMBUS_QUESTION_PACK_V1',
      pack: {
        packId: activePackId ?? `pack_${makeId()}`,
        title: title.trim() || 'NIMBUS Pack',
        topic: topic.trim() || 'General',
        updatedAtIso: new Date().toISOString(),
        questions,
      },
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    triggerDownload(blob, `${slugify(title)}.json`);
  }

  function exportCsv(): void {
    const csv = serializeQuestionsToCsv(questions);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    triggerDownload(blob, `${slugify(title)}.csv`);
  }

  function exportXlsx(): void {
    const bytes = serializeQuestionsToXlsx(questions);
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const blob = new Blob([copy], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    triggerDownload(blob, `${slugify(title)}.xlsx`);
  }

  function downloadTemplate(format: 'csv' | 'xlsx'): void {
    const templateRows: readonly MatchQuestionInput[] = [
      {
        questionId: 'q_001',
        orderIndex: 0,
        questionType: 'MULTIPLE_CHOICE',
        subject: 'Subject Name',
        topic: 'Topic Name',
        chapter: 'Chapter 1',
        prompt: 'Replace with your question prompt',
        options: [
          { optionId: 'a', label: 'Option A' },
          { optionId: 'b', label: 'Option B' },
          { optionId: 'c', label: 'Option C' },
          { optionId: 'd', label: 'Option D' },
        ],
        correctOptionId: 'a',
        explanation: 'Optional explanation',
        timeLimitSec: 60,
        basePoints: 500,
      },
    ];
    if (format === 'csv') {
      const csv = serializeQuestionsToCsv(templateRows);
      triggerDownload(new Blob([csv], { type: 'text/csv;charset=utf-8' }), 'nimbus-question-template.csv');
    } else {
      const bytes = serializeQuestionsToXlsx(templateRows);
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      triggerDownload(
        new Blob([copy], {
          type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        }),
        'nimbus-question-template.xlsx',
      );
    }
  }

  async function processImportFile(file: File): Promise<void> {
    setImportError('');
    setStagedImport(null);
    if (file.size > 4 * 1024 * 1024) {
      setImportError('File exceeds 4 MB limit.');
      return;
    }

    setImportBusy(true);
    try {
      const lower = file.name.toLowerCase();
      const staged = lower.endsWith('.xlsx')
        ? await stageQuestionFileImport({
            fileName: file.name,
            arrayBuffer: await file.arrayBuffer(),
            existingQuestions: questions,
          })
        : await stageQuestionFileImport({
            fileName: file.name,
            textContent: await file.text(),
            existingQuestions: questions,
          });
      setStagedImport(staged);
      setSubView('import');
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Unable to stage file for import.');
    } finally {
      setImportBusy(false);
    }
  }

  async function onFileSelected(event: ChangeEvent<HTMLInputElement>): Promise<void> {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    await processImportFile(file);
  }

  async function onDropFile(event: DragEvent<HTMLDivElement>): Promise<void> {
    event.preventDefault();
    setDragActive(false);
    const file = event.dataTransfer.files?.[0];
    if (!file) return;
    await processImportFile(file);
  }

  function commitStagedImport(mode: 'append' | 'replace'): void {
    if (!stagedImport) return;
    const duplicatesToInclude = includeDuplicates
      ? stagedImport.duplicateRows
          .filter((row): row is typeof row & { question: MatchQuestionInput } => Boolean(row.question))
          .map((row) => ({
            ...row.question,
            questionId: `q_${makeId().slice(0, 10)}`,
          }))
      : [];

    const incoming = [...stagedImport.validQuestions, ...duplicatesToInclude];
    if (incoming.length === 0) {
      setImportError('No importable valid questions selected.');
      return;
    }

    if (mode === 'replace') {
      const nextList = incoming.slice(0, 500).map((q, idx) => ({ ...q, orderIndex: idx }));
      setQuestions(nextList);
      if (stagedImport.detectedTitle) setTitle(stagedImport.detectedTitle);
      if (stagedImport.detectedTopic) setTopic(stagedImport.detectedTopic);
      setActivePackId(null);
      setNotice(
        `Replaced draft with ${nextList.length} validated questions from ${stagedImport.format.toUpperCase()}. Save pack to persist.`,
      );
    } else {
      setQuestions((current) => {
        const merged = [...current, ...incoming].slice(0, 500);
        return merged.map((q, idx) => ({ ...q, orderIndex: idx }));
      });
      setNotice(
        `Appended ${incoming.length} validated questions from ${stagedImport.format.toUpperCase()}. Save pack to persist.`,
      );
    }

    setStagedImport(null);
    setImportError('');
    setSubView('editor');
  }

  const previewQuestion = questions[Math.min(previewIndex, Math.max(0, questions.length - 1))] ?? null;

  return (
    <div className="grid min-w-0 gap-6 lg:grid-cols-[280px_minmax(0,1fr)]">
      {/* Left Sidebar: Saved Packs */}
      <aside className="calm-panel flex min-w-0 flex-col rounded-3xl p-4 sm:p-5">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <h2 className="font-display text-base font-extrabold text-[#1D1628]">
                Question Packs
              </h2>
              {cloudSynced && (
                <span
                  title="Synced with Worker QuestionBank Durable Object"
                  className="inline-flex items-center gap-1 rounded-full border border-[#1FA971]/35 bg-[#DDF7EB] px-2 py-0.5 text-[10px] font-bold text-[#116945]"
                >
                  <Cloud className="h-3 w-3" /> Synced
                </span>
              )}
            </div>
            <p className="text-xs font-medium text-[#544C63] tabular-nums">{packs.length} saved</p>
          </div>
          <Button
            size="sm"
            variant="primary"
            onClick={createNewPack}
            leftIcon={<FolderPlus className="h-3.5 w-3.5" />}
          >
            New
          </Button>
        </div>

        <div className="relative mt-4">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[#544C63]" />
          <input
            type="search"
            value={packQuery}
            onChange={(e) => setPackQuery(e.target.value)}
            placeholder="Filter packs…"
            aria-label="Filter saved question packs"
            className="box-border w-full max-w-full rounded-xl border border-[#DFD8C8] bg-[#FAF8F2] py-2 pr-3 pl-9 text-xs font-medium text-[#1D1628] placeholder:text-[#544C63]/65 outline-none focus:border-[#6C3CE9] focus:bg-white"
          />
        </div>

        <div className="mt-2.5 grid min-w-0 grid-cols-2 gap-2">
          <select
            aria-label="Filter packs by topic"
            value={packTopicFilter}
            onChange={(e) => setPackTopicFilter(e.target.value)}
            className="box-border w-full min-w-0 rounded-xl border border-[#DFD8C8] bg-[#FAF8F2] px-2.5 py-2 text-[11px] font-medium text-[#1D1628] outline-none focus:border-[#6C3CE9] focus:bg-white"
          >
            <option value="ALL">All topics</option>
            {packTopicCounts.map(([t, info]) => (
              <option key={t} value={t}>
                {t} ({info.questions})
              </option>
            ))}
          </select>
          <select
            aria-label="Filter packs by question count"
            value={packCountFilter}
            onChange={(e) =>
              setPackCountFilter(e.target.value as 'ALL' | '1-5' | '6-15' | '16+')
            }
            className="box-border w-full min-w-0 rounded-xl border border-[#DFD8C8] bg-[#FAF8F2] px-2.5 py-2 text-[11px] font-medium text-[#1D1628] outline-none focus:border-[#6C3CE9] focus:bg-white"
          >
            <option value="ALL">Any count</option>
            <option value="1-5">1–5 Qs</option>
            <option value="6-15">6–15 Qs</option>
            <option value="16+">16+ Qs</option>
          </select>
        </div>

        <div className="mt-3 max-h-[420px] space-y-2 overflow-y-auto pr-0.5">
          {filteredPacks.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[#DFD8C8] bg-[#FAF8F2] p-4 text-center">
              <p className="text-xs font-medium text-[#544C63]">
                {packs.length === 0
                  ? 'No saved question packs yet. Create a pack or import JSON, CSV, or XLSX questions.'
                  : 'No packs match your filter.'}
              </p>
              {packs.length === 0 && (
                <div className="mt-3 flex flex-wrap justify-center gap-2">
                  <Button size="sm" variant="secondary" onClick={createNewPack}>
                    New Draft
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setSubView('import')}>
                    Import File
                  </Button>
                </div>
              )}
            </div>
          ) : (
            filteredPacks.map((pack) => {
              const isSelected = pack.packId === activePackId;
              return (
                <div
                  key={pack.packId}
                  className={[
                    'rounded-2xl border p-3 transition-colors',
                    isSelected
                      ? 'border-[#6C3CE9] bg-[#EDE6FF]/55 shadow-xs'
                      : 'border-[#DFD8C8] bg-[#FAF8F2] hover:border-[#6C3CE9]/45 hover:bg-white',
                  ].join(' ')}
                >
                  <button
                    type="button"
                    onClick={() => selectPack(pack)}
                    className="w-full text-left"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <p className="truncate text-sm font-bold text-[#1D1628]">{pack.title}</p>
                      <span
                        className={[
                          'shrink-0 rounded-full px-1.5 py-0.5 font-mono text-[10px] font-bold',
                          serverPackIds.has(pack.packId)
                            ? 'bg-[#DDF7EB] text-[#116945]'
                            : 'bg-[#FFF0D6] text-[#8A5A00]',
                        ].join(' ')}
                      >
                        {serverPackIds.has(pack.packId) ? 'Server' : 'Local'}
                      </span>
                    </div>
                    <p className="mt-1 truncate text-[11px] font-medium text-[#544C63] tabular-nums">
                      {pack.topic} · {pack.questions.length}{' '}
                      {pack.questions.length === 1 ? 'question' : 'questions'}
                    </p>
                  </button>
                  <div className="mt-2.5 flex items-center gap-2 border-t border-[#DFD8C8]/80 pt-2">
                    <button
                      type="button"
                      onClick={() => duplicatePack(pack)}
                      className="inline-flex min-h-[28px] items-center gap-1 text-[11px] font-semibold text-[#544C63] hover:text-[#6C3CE9]"
                    >
                      <Copy className="h-3 w-3" /> Duplicate
                    </button>
                    {onUsePackInMatch && (
                      <button
                        type="button"
                        onClick={() => onUsePackInMatch(pack)}
                        className="ml-auto min-h-[28px] text-[11px] font-bold text-[#6C3CE9] hover:underline"
                      >
                        Use in match →
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>

        <div className="mt-4 rounded-2xl border border-[#DFD8C8] bg-[#FAF8F2] p-3.5 text-[11px] leading-relaxed text-[#544C63]">
          <p className="font-bold text-[#1D1628]">
            {cloudSynced ? 'Worker QuestionBank synced' : 'Browser-local library'}
          </p>
          <p className="mt-1">
            {cloudSynced
              ? 'Packs persist in Cloudflare Worker QuestionBank SQLite and sync across admin sessions. Export JSON, CSV, or XLSX anytime.'
              : 'Packs save to this device until synced with Worker QuestionBank. Export JSON, CSV, or XLSX to share packs across admin laptops.'}
          </p>
          {packs.length > 0 && (
            <div className="mt-3 border-t border-[#DFD8C8] pt-3">
              {confirmDeleteAllPacks ? (
                <div className="space-y-2 rounded-xl border border-[#E64946]/45 bg-[#FDE5E4] p-2.5 text-[#8C1D1B]">
                  <p className="font-bold">
                    Delete all {packs.length} Question Pack{packs.length === 1 ? '' : 's'}?
                  </p>
                  <p>
                    Removes every saved Question Pack. Student Registry, active matches, and completed archives are preserved.
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    <Button
                      size="sm"
                      variant="danger"
                      loading={deleteAllBusy}
                      onClick={() => void deleteAllPacks()}
                    >
                      Confirm Delete All
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={deleteAllBusy}
                      onClick={() => setConfirmDeleteAllPacks(false)}
                    >
                      Cancel
                    </Button>
                  </div>
                </div>
              ) : (
                <Button
                  size="sm"
                  variant="danger"
                  className="w-full"
                  onClick={() => setConfirmDeleteAllPacks(true)}
                  leftIcon={<Trash2 className="h-3.5 w-3.5" />}
                >
                  Delete All Packs
                </Button>
              )}
            </div>
          )}
        </div>
      </aside>

      {/* Main Content Area */}
      <section className="calm-panel min-w-0 max-w-full rounded-3xl p-4 sm:p-6">
        {/* Top Action Bar & Sub-tabs */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#DFD8C8] pb-4">
          <div className="flex w-full max-w-full flex-wrap gap-1 rounded-xl border border-[#DFD8C8] bg-[#FAF8F2] p-1 sm:w-auto">
            {(
              [
                { id: 'editor', label: 'Question Editor', icon: FileText },
                { id: 'import', label: 'Import Studio', icon: Upload },
                { id: 'preview', label: 'Student Preview', icon: Eye },
              ] as const
            ).map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                onClick={() => setSubView(id)}
                className={[
                  'inline-flex min-h-[38px] flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold whitespace-nowrap transition-colors sm:flex-initial',
                  subView === id
                    ? 'bg-[#6C3CE9] text-white shadow-xs'
                    : 'text-[#544C63] hover:bg-white hover:text-[#1D1628]',
                ].join(' ')}
              >
                <Icon className="h-3.5 w-3.5" />
                {label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="secondary"
              onClick={exportJson}
              leftIcon={<Download className="h-3.5 w-3.5" />}
            >
              JSON
            </Button>
            <Button
              size="sm"
              variant="secondary"
              onClick={exportCsv}
              leftIcon={<Download className="h-3.5 w-3.5" />}
            >
              CSV
            </Button>
            <Button
              size="sm"
              variant="secondary"
              onClick={exportXlsx}
              leftIcon={<FileSpreadsheet className="h-3.5 w-3.5" />}
            >
              XLSX
            </Button>
            <Button
              size="sm"
              variant="primary"
              onClick={() => void validateAndSavePack()}
              leftIcon={<Save className="h-3.5 w-3.5" />}
            >
              Save Pack
            </Button>
          </div>
        </div>

        {/* Notices & Errors */}
        {notice && (
          <div
            role="status"
            className="mt-4 flex items-center gap-2 rounded-2xl border border-[#1FA971]/40 bg-[#DDF7EB] px-4 py-3 text-xs font-semibold text-[#116945]"
          >
            <CheckCircle2 className="h-4 w-4 shrink-0 text-[#1FA971]" />
            <span>{notice}</span>
          </div>
        )}

        {validationErrors.length > 0 && (
          <div
            role="alert"
            className="mt-4 rounded-2xl border border-[#E64946]/45 bg-[#FDE5E4] p-4 text-xs text-[#8C1D1B]"
          >
            <p className="font-bold">
              Fix {validationErrors.length} validation issue{validationErrors.length === 1 ? '' : 's'}:
            </p>
            <ul className="mt-2 list-disc space-y-1 pl-5 font-medium">
              {validationErrors.slice(0, 20).map((err, i) => (
                <li key={i}>{err}</li>
              ))}
            </ul>
          </div>
        )}

        {/* SUB-VIEW 1: EDITOR */}
        {subView === 'editor' && (
          <div className="mt-5 min-w-0 space-y-5">
            <div className="grid min-w-0 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
              <Input
                label="Pack title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                maxLength={120}
                placeholder="e.g. Buildathon 2.0 CS Finals"
              />
              <Input
                label="Block Subject"
                value={blockSubject}
                onChange={(e) => setBlockSubject(e.target.value)}
                maxLength={80}
                placeholder="e.g. Operating Systems"
              />
              <Input
                label="Block Topic"
                value={topic}
                onChange={(e) => setTopic(e.target.value)}
                maxLength={80}
                placeholder="e.g. Distributed Systems"
              />
              <Input
                label="Block Chapter"
                value={blockChapter}
                onChange={(e) => setBlockChapter(e.target.value)}
                maxLength={80}
                placeholder="e.g. Chapter 3"
              />
            </div>

            {/* Filter & Summary Bar */}
            <div className="calm-subpanel min-w-0 space-y-3 rounded-2xl p-3.5">
              <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
                <div className="grid min-w-0 flex-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                  <div className="relative min-w-0">
                    <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[#544C63]" />
                    <input
                      type="search"
                      value={questionQuery}
                      onChange={(e) => setQuestionQuery(e.target.value)}
                      placeholder="Search prompts, subject, chapter, ID…"
                      aria-label="Search questions"
                      className="box-border w-full max-w-full rounded-xl border border-[#DFD8C8] bg-white py-2 pr-3 pl-9 text-xs font-medium text-[#1D1628] placeholder:text-[#544C63]/65 outline-none focus:border-[#6C3CE9]"
                    />
                  </div>
                  <select
                    aria-label="Filter questions by subject"
                    value={questionSubjectFilter}
                    onChange={(e) => setQuestionSubjectFilter(e.target.value)}
                    className="box-border w-full min-w-0 rounded-xl border border-[#DFD8C8] bg-white px-3 py-2 text-xs font-medium text-[#1D1628] outline-none focus:border-[#6C3CE9]"
                  >
                    <option value="ALL">All subjects ({activePackSubjectCounts.length})</option>
                    {activePackSubjectCounts.map(([s, cnt]) => (
                      <option key={s} value={s}>
                        {s} ({cnt})
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label="Filter questions by topic"
                    value={questionTopicFilter}
                    onChange={(e) => setQuestionTopicFilter(e.target.value)}
                    className="box-border w-full min-w-0 rounded-xl border border-[#DFD8C8] bg-white px-3 py-2 text-xs font-medium text-[#1D1628] outline-none focus:border-[#6C3CE9]"
                  >
                    <option value="ALL">All topics ({questions.length})</option>
                    {activePackTopicCounts.map(([t, cnt]) => (
                      <option key={t} value={t}>
                        {t} ({cnt})
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label="Filter questions by chapter"
                    value={questionChapterFilter}
                    onChange={(e) => setQuestionChapterFilter(e.target.value)}
                    className="box-border w-full min-w-0 rounded-xl border border-[#DFD8C8] bg-white px-3 py-2 text-xs font-medium text-[#1D1628] outline-none focus:border-[#6C3CE9]"
                  >
                    <option value="ALL">All chapters ({activePackChapterCounts.length})</option>
                    {activePackChapterCounts.map(([c, cnt]) => (
                      <option key={c} value={c}>
                        {c} ({cnt})
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label="Filter questions by type"
                    value={questionTypeFilter}
                    onChange={(e) => setQuestionTypeFilter(e.target.value as 'ALL' | QuestionType)}
                    className="box-border w-full min-w-0 rounded-xl border border-[#DFD8C8] bg-white px-3 py-2 text-xs font-medium text-[#1D1628] outline-none focus:border-[#6C3CE9]"
                  >
                    <option value="ALL">All types ({questions.length})</option>
                    <option value="MULTIPLE_CHOICE">Multiple Choice ({questionTypeCounts.mcq})</option>
                    <option value="EXACT_MATCH">Fill in the Blank ({questionTypeCounts.exact})</option>
                  </select>
                  <select
                    aria-label="Filter by time limit"
                    value={timeFilter}
                    onChange={(e) => setTimeFilter(e.target.value as 'ALL' | '60' | '120' | 'CUSTOM')}
                    className="box-border w-full min-w-0 rounded-xl border border-[#DFD8C8] bg-white px-3 py-2 text-xs font-medium text-[#1D1628] outline-none focus:border-[#6C3CE9]"
                  >
                    <option value="ALL">All timers ({questions.length})</option>
                    <option value="60">60s official ({timerCounts.t60})</option>
                    <option value="120">120s official ({timerCounts.t120})</option>
                    <option value="CUSTOM">Custom timers ({timerCounts.tCustom})</option>
                  </select>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 sm:justify-end">
                  <span className="text-xs font-semibold text-[#544C63] tabular-nums">
                    {validQuestionCount}/{questions.length} valid
                  </span>
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={questions.length >= 500}
                    onClick={() =>
                      setQuestions((current) => [...current, createBlankQuestion(current.length)])
                    }
                    leftIcon={<Plus className="h-3.5 w-3.5" />}
                  >
                    Add Question
                  </Button>
                </div>
              </div>

              {/* Topic-wise & Timer-wise question counts */}
              <div className="flex flex-wrap items-center gap-2 border-t border-[#DFD8C8] pt-2.5 text-[11px] font-semibold tabular-nums">
                <span className="text-[#544C63]">Timers:</span>
                <button
                  type="button"
                  onClick={() => setTimeFilter((f) => (f === '60' ? 'ALL' : '60'))}
                  className={`rounded-lg border px-2.5 py-1 transition-colors ${
                    timeFilter === '60'
                      ? 'border-[#6C3CE9] bg-[#EDE6FF] text-[#6C3CE9]'
                      : 'border-[#DFD8C8] bg-white text-[#544C63] hover:text-[#1D1628]'
                  }`}
                >
                  60s: {timerCounts.t60}
                </button>
                <button
                  type="button"
                  onClick={() => setTimeFilter((f) => (f === '120' ? 'ALL' : '120'))}
                  className={`rounded-lg border px-2.5 py-1 transition-colors ${
                    timeFilter === '120'
                      ? 'border-[#6C3CE9] bg-[#EDE6FF] text-[#6C3CE9]'
                      : 'border-[#DFD8C8] bg-white text-[#544C63] hover:text-[#1D1628]'
                  }`}
                >
                  120s: {timerCounts.t120}
                </button>
                <button
                  type="button"
                  onClick={() => setTimeFilter((f) => (f === 'CUSTOM' ? 'ALL' : 'CUSTOM'))}
                  className={`rounded-lg border px-2.5 py-1 transition-colors ${
                    timeFilter === 'CUSTOM'
                      ? 'border-[#6C3CE9] bg-[#EDE6FF] text-[#6C3CE9]'
                      : 'border-[#DFD8C8] bg-white text-[#544C63] hover:text-[#1D1628]'
                  }`}
                >
                  Custom: {timerCounts.tCustom}
                </button>
                <span className="ml-1 text-[#544C63]">Types:</span>
                <span className="rounded-lg border border-[#DFD8C8] bg-white px-2 py-1 text-[#1D1628]">
                  MCQ: {questionTypeCounts.mcq}
                </span>
                <span className="rounded-lg border border-[#DFD8C8] bg-white px-2 py-1 text-[#1D1628]">
                  Blank: {questionTypeCounts.exact}
                </span>
                {activePackSubjectCounts.length > 0 && (
                  <>
                    <span className="ml-1 text-[#544C63]">Subjects:</span>
                    {activePackSubjectCounts.map(([s, cnt]) => (
                      <button
                        key={s}
                        type="button"
                        onClick={() => setQuestionSubjectFilter((f) => (f === s ? 'ALL' : s))}
                        className={`rounded-lg border px-2.5 py-1 transition-colors ${
                          questionSubjectFilter === s
                            ? 'border-[#6C3CE9] bg-[#EDE6FF] text-[#6C3CE9]'
                            : 'border-[#DFD8C8] bg-white text-[#544C63] hover:text-[#1D1628]'
                        }`}
                      >
                        {s}: {cnt}
                      </button>
                    ))}
                  </>
                )}
                <span className="ml-1 text-[#544C63]">Topics:</span>
                {activePackTopicCounts.map(([t, cnt]) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setQuestionTopicFilter((f) => (f === t ? 'ALL' : t))}
                    className={`rounded-lg border px-2.5 py-1 transition-colors ${
                      questionTopicFilter === t
                        ? 'border-[#F5B700] bg-[#FFF0D6] text-[#8A5A00]'
                        : 'border-[#DFD8C8] bg-white text-[#544C63] hover:text-[#1D1628]'
                    }`}
                  >
                    {t}: {cnt}
                  </button>
                ))}
              </div>
            </div>

            {/* Bulk Multi-Select Toolbar + Pagination */}
            {filteredQuestionEntries.length > 0 && (() => {
              const totalPages = Math.max(1, Math.ceil(filteredQuestionEntries.length / QUESTIONS_PER_PAGE));
              const clampedPage = Math.min(questionPage, totalPages);
              const paged = filteredQuestionEntries.slice(
                (clampedPage - 1) * QUESTIONS_PER_PAGE,
                clampedPage * QUESTIONS_PER_PAGE,
              );
              const pagedIds = paged.map((e) => e.item.questionId);
              const allPageSelected =
                pagedIds.length > 0 && pagedIds.every((id) => selectedQuestionIds.includes(id));

              return (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#DFD8C8] bg-[#FAF8F2] px-3.5 py-2.5 text-xs">
                    <div className="flex flex-wrap items-center gap-2">
                      <label className="inline-flex cursor-pointer items-center gap-1.5 font-bold text-[#1D1628]">
                        <input
                          type="checkbox"
                          checked={allPageSelected}
                          onChange={() => {
                            if (allPageSelected) {
                              setSelectedQuestionIds((cur) => cur.filter((id) => !pagedIds.includes(id)));
                            } else {
                              setSelectedQuestionIds((cur) => [...new Set([...cur, ...pagedIds])]);
                            }
                          }}
                          className="h-4 w-4 rounded border-[#DFD8C8] accent-[#0F4C5C]"
                        />
                        Select Page ({selectedQuestionIds.length} selected)
                      </label>
                      {selectedQuestionIds.length > 0 && (
                        <>
                          <Button
                            type="button"
                            size="sm"
                            variant="secondary"
                            onClick={() => {
                              const picked = questions.filter((q) =>
                                selectedQuestionIds.includes(q.questionId),
                              );
                              triggerDownload(
                                new Blob([serializeQuestionsToCsv(picked)], {
                                  type: 'text/csv;charset=utf-8',
                                }),
                                `${slugify(title)}-selected.csv`,
                              );
                            }}
                          >
                            Export Selected CSV
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="danger"
                            disabled={questions.length - selectedQuestionIds.length < 1}
                            onClick={() => {
                              setQuestions((cur) =>
                                cur.filter((q) => !selectedQuestionIds.includes(q.questionId)),
                              );
                              setSelectedQuestionIds([]);
                              setNotice('Removed selected questions from draft. Click Validate & Save Pack to persist.');
                            }}
                          >
                            Delete Selected
                          </Button>
                        </>
                      )}
                    </div>

                    {totalPages > 1 && (
                      <div className="flex items-center gap-2 font-mono">
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          disabled={clampedPage <= 1}
                          onClick={() => setQuestionPage((p) => Math.max(1, p - 1))}
                        >
                          Prev
                        </Button>
                        <span className="font-bold text-[#544C63]">
                          Page {clampedPage}/{totalPages}
                        </span>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          disabled={clampedPage >= totalPages}
                          onClick={() => setQuestionPage((p) => Math.min(totalPages, p + 1))}
                        >
                          Next
                        </Button>
                      </div>
                    )}
                  </div>

                  {/* Question List */}
                  <div className="space-y-4">
                    {paged.map(({ item: q, originalIndex }) => {
                      const isQuestionValid = isQuestionEntryValid(q);
                      const qType: QuestionType = q.questionType ?? 'MULTIPLE_CHOICE';
                      const isChecked = selectedQuestionIds.includes(q.questionId);

                      return (
                        <article
                          key={q.questionId}
                          className="calm-subpanel min-w-0 rounded-2xl p-4 sm:p-5"
                        >
                          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2.5">
                              <input
                                type="checkbox"
                                checked={isChecked}
                                aria-label={`Select question ${originalIndex + 1}`}
                                onChange={() =>
                                  setSelectedQuestionIds((cur) =>
                                    isChecked
                                      ? cur.filter((id) => id !== q.questionId)
                                      : [...cur, q.questionId],
                                  )
                                }
                                className="h-4 w-4 rounded border-[#DFD8C8] accent-[#0F4C5C]"
                              />
                              <span className="rounded-lg bg-[#EDE6FF] px-2 py-0.5 font-mono text-xs font-bold text-[#6C3CE9] tabular-nums">
                                Question #{originalIndex + 1}
                              </span>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${
                            isQuestionValid
                              ? 'bg-[#DDF7EB] text-[#116945]'
                              : 'bg-[#FFF0D6] text-[#8A5A00]'
                          }`}
                        >
                          {isQuestionValid ? 'Valid' : 'Needs completion'}
                        </span>
                        <span className="hidden font-mono text-[11px] text-[#544C63] sm:inline">
                          {q.questionId}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setPreviewIndex(originalIndex);
                            setSubView('preview');
                          }}
                          className="min-h-[34px] rounded-lg border border-[#DFD8C8] bg-white px-2.5 py-1 text-[11px] font-bold text-[#1D1628] hover:border-[#6C3CE9] hover:text-[#6C3CE9]"
                          title="Preview question"
                        >
                          Preview
                        </button>
                        <button
                          type="button"
                          onClick={() => duplicateQuestion(originalIndex)}
                          className="grid h-[34px] w-[34px] place-items-center rounded-lg border border-[#DFD8C8] bg-white text-[#544C63] hover:border-[#6C3CE9] hover:text-[#1D1628]"
                          title="Duplicate question"
                          aria-label={`Duplicate question ${originalIndex + 1}`}
                        >
                          <Copy className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => moveQuestion(originalIndex, -1)}
                          disabled={originalIndex === 0}
                          className="grid h-[34px] w-[34px] place-items-center rounded-lg border border-[#DFD8C8] bg-white text-[#544C63] hover:border-[#6C3CE9] hover:text-[#1D1628] disabled:opacity-35"
                          title="Move up"
                          aria-label={`Move question ${originalIndex + 1} up`}
                        >
                          <ArrowUp className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => moveQuestion(originalIndex, 1)}
                          disabled={originalIndex === questions.length - 1}
                          className="grid h-[34px] w-[34px] place-items-center rounded-lg border border-[#DFD8C8] bg-white text-[#544C63] hover:border-[#6C3CE9] hover:text-[#1D1628] disabled:opacity-35"
                          title="Move down"
                          aria-label={`Move question ${originalIndex + 1} down`}
                        >
                          <ArrowDown className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => removeQuestion(originalIndex)}
                          disabled={questions.length <= 1}
                          className="grid h-[34px] w-[34px] place-items-center rounded-lg border border-[#E64946]/35 bg-[#FDE5E4]/65 text-[#8C1D1B] hover:bg-[#FDE5E4] disabled:opacity-35"
                          title="Remove question"
                          aria-label={`Remove question ${originalIndex + 1}`}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>

                    <label className="mb-1.5 block text-xs font-bold text-[#1D1628]">
                      Prompt
                    </label>
                    <textarea
                      value={q.prompt}
                      onChange={(e) => updateQuestion(originalIndex, { prompt: e.target.value })}
                      rows={2}
                      maxLength={4000}
                      placeholder="Enter the competition question prompt…"
                      className="box-border w-full max-w-full rounded-xl border border-[#DFD8C8] bg-white p-3 text-sm font-medium text-[#1D1628] placeholder:text-[#544C63]/60 outline-none focus:border-[#6C3CE9]"
                    />

                    <div className="mt-3 min-w-0">
                      <div className="max-w-xs min-w-0">
                        <label className="mb-1 block text-[11px] font-bold text-[#544C63]">
                          Question type
                        </label>
                        <select
                          value={qType}
                          onChange={(e) => {
                            const nextType = e.target.value as QuestionType;
                            if (nextType === 'EXACT_MATCH') {
                              updateQuestion(originalIndex, {
                                questionType: 'EXACT_MATCH',
                                options: [],
                                correctOptionId:
                                  q.acceptedAnswers?.[0] ??
                                  (q.options.some((o) => o.optionId === q.correctOptionId)
                                    ? ''
                                    : q.correctOptionId),
                                acceptedAnswers: q.acceptedAnswers ?? [],
                              });
                            } else {
                              const restoredOptions =
                                q.options.length >= 2
                                  ? q.options
                                  : [
                                      { optionId: 'a', label: '' },
                                      { optionId: 'b', label: '' },
                                      { optionId: 'c', label: '' },
                                      { optionId: 'd', label: '' },
                                    ];
                              updateQuestion(originalIndex, {
                                questionType: 'MULTIPLE_CHOICE',
                                options: restoredOptions,
                                correctOptionId: restoredOptions[0]?.optionId ?? 'a',
                                acceptedAnswers: undefined,
                              });
                            }
                          }}
                          className="box-border w-full max-w-full rounded-xl border border-[#DFD8C8] bg-white px-3 py-2 text-xs font-semibold text-[#1D1628] outline-none focus:border-[#6C3CE9]"
                        >
                          <option value="MULTIPLE_CHOICE">Multiple Choice (2–8 options)</option>
                          <option value="EXACT_MATCH">Exact-Match Blank Answer</option>
                        </select>
                      </div>
                    </div>

                    {qType === 'MULTIPLE_CHOICE' ? (
                      <>
                        {/* Options Grid */}
                        <div className="mt-3.5 grid min-w-0 gap-3 sm:grid-cols-2">
                          {q.options.map((option, optIdx) => {
                            const isCorrect = option.optionId === q.correctOptionId;
                            return (
                              <div key={option.optionId} className="min-w-0 space-y-1">
                                <div className="flex items-center justify-between">
                                  <label className="text-[11px] font-bold text-[#1D1628]">
                                    Option {option.optionId.toUpperCase()}
                                    {isCorrect ? (
                                      <span className="ml-1.5 text-[#116945]">· Correct</span>
                                    ) : null}
                                  </label>
                                  {q.options.length > 2 && (
                                    <button
                                      type="button"
                                      onClick={() => removeOption(originalIndex, optIdx)}
                                      className="text-[10px] font-semibold text-[#544C63] hover:text-[#E64946]"
                                    >
                                      Remove
                                    </button>
                                  )}
                                </div>
                                <input
                                  value={option.label}
                                  maxLength={1000}
                                  onChange={(e) => updateOption(originalIndex, optIdx, e.target.value)}
                                  placeholder={`Answer choice ${option.optionId.toUpperCase()}`}
                                  className={[
                                    'box-border w-full max-w-full rounded-xl border bg-white px-3 py-2 text-xs font-medium text-[#1D1628] placeholder:text-[#544C63]/60 outline-none focus:border-[#6C3CE9]',
                                    isCorrect
                                      ? 'border-[#1FA971] bg-[#DDF7EB]/35'
                                      : 'border-[#DFD8C8]',
                                  ].join(' ')}
                                />
                              </div>
                            );
                          })}
                        </div>

                        {q.options.length < 8 && (
                          <button
                            type="button"
                            onClick={() => addOption(originalIndex)}
                            className="mt-2.5 text-xs font-bold text-[#6C3CE9] hover:underline"
                          >
                            + Add another option ({q.options.length}/8)
                          </button>
                        )}
                      </>
                    ) : (
                      <div className="mt-3.5 space-y-3 rounded-2xl border border-[#1FA971]/40 bg-[#DDF7EB]/40 p-3.5">
                        <div>
                          <label className="mb-1 block text-[11px] font-bold text-[#116945]">
                            Expected exact-match answer
                          </label>
                          <input
                            value={q.correctOptionId}
                            maxLength={256}
                            onChange={(e) => {
                              const primary = e.target.value;
                              const existingRest = (q.acceptedAnswers ?? []).slice(1);
                              updateQuestion(originalIndex, {
                                correctOptionId: primary,
                                acceptedAnswers: primary.trim()
                                  ? [primary, ...existingRest]
                                  : existingRest,
                              });
                            }}
                            placeholder="e.g. Consistent Hashing"
                            className="box-border w-full max-w-full rounded-xl border border-[#1FA971]/60 bg-white px-3 py-2 text-xs font-semibold text-[#1D1628] placeholder:text-[#544C63]/60 outline-none focus:border-[#6C3CE9]"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-[11px] font-bold text-[#544C63]">
                            Additional accepted aliases (optional, separated by |)
                          </label>
                          <input
                            value={(q.acceptedAnswers ?? []).slice(1).join(' | ')}
                            maxLength={512}
                            onChange={(e) => {
                              const aliases = e.target.value
                                .split('|')
                                .map((s) => s.trim())
                                .filter(Boolean);
                              const primary = q.correctOptionId.trim();
                              updateQuestion(originalIndex, {
                                acceptedAnswers: primary ? [primary, ...aliases] : aliases,
                              });
                            }}
                            placeholder="e.g. hash ring | consistent hash"
                            className="box-border w-full max-w-full rounded-xl border border-[#DFD8C8] bg-white px-3 py-2 text-xs font-medium text-[#1D1628] placeholder:text-[#544C63]/60 outline-none focus:border-[#6C3CE9]"
                          />
                          <p className="mt-1 text-[10px] font-medium text-[#544C63]">
                            Extra spaces and uppercase/lowercase differences are ignored automatically when checking answers.
                          </p>
                        </div>
                      </div>
                    )}

                    {/* Parameters row */}
                    <div className="mt-4 grid min-w-0 gap-3 sm:grid-cols-3">
                      {qType === 'MULTIPLE_CHOICE' && (
                        <div className="min-w-0">
                          <label className="mb-1 block text-[11px] font-bold text-[#544C63]">
                            Correct option
                          </label>
                          <select
                            value={q.correctOptionId}
                            onChange={(e) =>
                              updateQuestion(originalIndex, { correctOptionId: e.target.value })
                            }
                            className="box-border w-full max-w-full rounded-xl border border-[#DFD8C8] bg-white px-3 py-2 text-xs font-semibold text-[#1D1628] outline-none focus:border-[#6C3CE9]"
                          >
                            {q.options.map((o) => (
                              <option key={o.optionId} value={o.optionId}>
                                Option {o.optionId.toUpperCase()}
                              </option>
                            ))}
                          </select>
                        </div>
                      )}

                      <div className="min-w-0">
                        <label className="mb-1 block text-[11px] font-bold text-[#544C63]">
                          Time limit (sec)
                        </label>
                        <div className="flex min-w-0 items-center gap-1.5">
                          <input
                            type="number"
                            min={5}
                            max={3600}
                            value={q.timeLimitSec}
                            onChange={(e) =>
                              updateQuestion(originalIndex, {
                                timeLimitSec: Math.max(5, Number(e.target.value) || 60),
                              })
                            }
                            className="box-border w-full min-w-0 rounded-xl border border-[#DFD8C8] bg-white px-3 py-2 font-mono text-xs font-bold text-[#1D1628] tabular-nums outline-none focus:border-[#6C3CE9]"
                          />
                          <button
                            type="button"
                            onClick={() => updateQuestion(originalIndex, { timeLimitSec: 60 })}
                            className="shrink-0 rounded-lg border border-[#DFD8C8] bg-white px-2 py-2 font-mono text-[11px] font-bold text-[#544C63] hover:border-[#6C3CE9] hover:text-[#6C3CE9]"
                          >
                            60s
                          </button>
                          <button
                            type="button"
                            onClick={() => updateQuestion(originalIndex, { timeLimitSec: 120 })}
                            className="shrink-0 rounded-lg border border-[#DFD8C8] bg-white px-2 py-2 font-mono text-[11px] font-bold text-[#544C63] hover:border-[#6C3CE9] hover:text-[#6C3CE9]"
                          >
                            120s
                          </button>
                        </div>
                      </div>

                      <div className="min-w-0">
                        <label className="mb-1 block text-[11px] font-bold text-[#544C63]">
                          Base points
                        </label>
                        <input
                          type="number"
                          min={0}
                          max={100000}
                          value={q.basePoints}
                          onChange={(e) =>
                            updateQuestion(originalIndex, {
                              basePoints: Math.max(0, Number(e.target.value) || 0),
                            })
                          }
                          className="box-border w-full max-w-full rounded-xl border border-[#DFD8C8] bg-white px-3 py-2 font-mono text-xs font-bold text-[#1D1628] tabular-nums outline-none focus:border-[#6C3CE9]"
                        />
                      </div>
                    </div>

                    <div className="mt-3">
                      <label className="mb-1 block text-[11px] font-bold text-[#544C63]">
                        Explanation (optional)
                      </label>
                      <textarea
                        value={q.explanation}
                        onChange={(e) =>
                          updateQuestion(originalIndex, { explanation: e.target.value })
                        }
                        rows={2}
                        maxLength={4000}
                        placeholder="Short rationale explaining the correct option…"
                        className="box-border w-full max-w-full rounded-xl border border-[#DFD8C8] bg-white p-2.5 text-xs font-medium text-[#1D1628] placeholder:text-[#544C63]/60 outline-none focus:border-[#6C3CE9]"
                      />
                    </div>

                    {questions.length < 500 && (
                      <div className="mt-3 flex justify-end border-t border-dashed border-[#DFD8C8] pt-3">
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          leftIcon={<Plus className="h-3.5 w-3.5" />}
                          onClick={() => insertQuestionAfter(originalIndex)}
                        >
                          Add Question Below
                        </Button>
                      </div>
                    )}
                  </article>
                );
              })}
                  </div>
                </>
              );
            })()}

            {filteredQuestionEntries.length === 0 && (
              <div className="rounded-2xl border border-dashed border-[#DFD8C8] bg-[#FAF8F2] p-8 text-center text-sm font-medium text-[#544C63]">
                No questions match your current search or timer filter.
              </div>
            )}

            {/* Bottom Pack Footer Actions */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#DFD8C8] pt-4">
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="primary"
                  onClick={() => void validateAndSavePack()}
                  leftIcon={<Save className="h-4 w-4" />}
                >
                  Validate & Save Pack
                </Button>
                {onUsePackInMatch && (
                  <Button
                    variant="emerald"
                    onClick={() => {
                      const saved = validateAndSavePack();
                      if (saved) onUsePackInMatch(saved);
                    }}
                  >
                    Save & Use in Match
                  </Button>
                )}
              </div>

              {activePack && (
                confirmDeletePackId === activePack.packId ? (
                  <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[#E64946]/45 bg-[#FDE5E4] px-3 py-1.5">
                    <span className="text-xs font-bold text-[#8C1D1B]">
                      Delete &ldquo;{activePack.title}&rdquo;?
                    </span>
                    <Button
                      variant="danger"
                      size="sm"
                      onClick={() => void deletePack(activePack.packId)}
                    >
                      Confirm Delete
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setConfirmDeletePackId(null)}
                    >
                      Cancel
                    </Button>
                  </div>
                ) : (
                  <Button
                    variant="danger"
                    size="sm"
                    onClick={() => setConfirmDeletePackId(activePack.packId)}
                    leftIcon={<Trash2 className="h-3.5 w-3.5" />}
                  >
                    Delete Pack
                  </Button>
                )
              )}
            </div>
          </div>
        )}

        {/* SUB-VIEW 2: STAGED IMPORT STUDIO */}
        {subView === 'import' && (
          <div className="mt-5 min-w-0 space-y-5">
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,.csv,.xlsx,application/json,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              className="hidden"
              onChange={(e) => void onFileSelected(e)}
            />

            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragActive(true);
              }}
              onDragLeave={() => setDragActive(false)}
              onDrop={(e) => void onDropFile(e)}
              className={[
                'rounded-3xl border-2 border-dashed p-6 text-center transition-colors sm:p-8',
                dragActive
                  ? 'border-[#6C3CE9] bg-[#EDE6FF]/70'
                  : 'border-[#DFD8C8] bg-[#FAF8F2]',
              ].join(' ')}
            >
              <Upload className="mx-auto h-9 w-9 text-[#6C3CE9]" />
              <h3 className="mt-3 font-display text-lg font-extrabold text-[#1D1628]">
                Stage JSON, CSV, or Excel (.xlsx) Questions
              </h3>
              <p className="mx-auto mt-1.5 max-w-lg text-xs leading-relaxed font-medium text-[#544C63]">
                Every row is validated against the NIMBUS competition schema before import. Invalid
                rows are flagged with exact diagnostics and never imported silently.
              </p>

              <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
                <Button
                  variant="primary"
                  loading={importBusy}
                  onClick={() => fileInputRef.current?.click()}
                  leftIcon={<Upload className="h-4 w-4" />}
                >
                  Choose File
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => downloadTemplate('csv')}
                  leftIcon={<Download className="h-3.5 w-3.5" />}
                >
                  CSV Template
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => downloadTemplate('xlsx')}
                  leftIcon={<FileSpreadsheet className="h-3.5 w-3.5" />}
                >
                  Excel Template
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() =>
                    triggerDownload(
                      new Blob(
                        [
                          JSON.stringify(
                            {
                              title: title || 'NIMBUS Question Pack',
                              topic: topic || 'Computer Science',
                              questions: [
                                {
                                  questionId: 'q_001',
                                  orderIndex: 0,
                                  questionType: 'MULTIPLE_CHOICE',
                                  subject: 'Subject Name',
                                  topic: topic || 'Topic Name',
                                  chapter: 'Chapter 1',
                                  prompt: 'Replace with your competition question prompt',
                                  options: [
                                    { optionId: 'a', label: 'Option A' },
                                    { optionId: 'b', label: 'Option B' },
                                    { optionId: 'c', label: 'Option C' },
                                    { optionId: 'd', label: 'Option D' },
                                  ],
                                  correctOptionId: 'a',
                                  explanation: 'Optional explanation shown according to reveal policy',
                                  timeLimitSec: 60,
                                  basePoints: 500,
                                },
                              ],
                            },
                            null,
                            2,
                          ),
                        ],
                        { type: 'application/json' },
                      ),
                      'nimbus-question-template.json',
                    )
                  }
                  leftIcon={<Download className="h-3.5 w-3.5" />}
                >
                  JSON Template
                </Button>
              </div>
            </div>

            {/* Universal Copy-Ready AI Prompt Card */}
            <div className="calm-subpanel min-w-0 space-y-3 rounded-3xl p-4 sm:p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <h4 className="flex items-center gap-2 font-display text-sm font-extrabold text-[#1D1628]">
                    <Sparkles className="h-4 w-4 shrink-0 text-[#0F4C5C]" />
                    Universal Copy-Ready AI Prompt (NIMBUS Schema)
                  </h4>
                  <p className="mt-0.5 text-xs font-medium text-[#544C63]">
                    Copy into ChatGPT, Gemini, or Claude, save the generated file as <code className="font-mono">.json</code>, and upload it above with Choose File.
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    leftIcon={<Copy className="h-3.5 w-3.5" />}
                    onClick={() => {
                      void navigator.clipboard?.writeText(universalAiPrompt);
                      setAiCopied(true);
                      window.setTimeout(() => setAiCopied(false), 2000);
                    }}
                  >
                    {aiCopied ? 'Copied Prompt' : 'Copy AI Prompt'}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    leftIcon={<Download className="h-3.5 w-3.5" />}
                    onClick={() =>
                      triggerDownload(
                        new Blob([universalAiPrompt], { type: 'text/plain;charset=utf-8' }),
                        'nimbus-universal-ai-prompt.txt',
                      )
                    }
                  >
                    Download (.txt)
                  </Button>
                </div>
              </div>

              <div className="w-full max-w-full overflow-x-auto rounded-2xl border border-[#DFD8C8] bg-white">
                <pre className="max-h-56 overflow-y-auto p-3.5 font-mono text-[11px] leading-relaxed whitespace-pre text-[#1D1628]">
                  {universalAiPrompt}
                </pre>
              </div>
            </div>

            {importError && (
              <div
                role="alert"
                className="flex items-start gap-2.5 rounded-2xl border border-[#E64946]/45 bg-[#FDE5E4] p-4 text-xs font-semibold text-[#8C1D1B]"
              >
                <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#E64946]" />
                <span>{importError}</span>
              </div>
            )}

            {stagedImport && (
              <div className="calm-subpanel min-w-0 space-y-4 rounded-3xl p-4 sm:p-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <h4 className="font-display text-base font-extrabold text-[#1D1628]">
                      Import Preview ({stagedImport.format.toUpperCase()})
                    </h4>
                    <p className="text-xs font-medium text-[#544C63]">
                      {stagedImport.detectedTitle ?? 'Uploaded file'} · {stagedImport.totalRows}{' '}
                      row{stagedImport.totalRows === 1 ? '' : 's'} analyzed
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-3 font-mono text-xs font-bold tabular-nums">
                    <span className="rounded-full bg-[#DDF7EB] px-2.5 py-0.5 text-[#116945]">
                      {stagedImport.validQuestions.length} valid
                    </span>
                    <span className="rounded-full bg-[#FFF0D6] px-2.5 py-0.5 text-[#8A5A00]">
                      {stagedImport.duplicateRows.length} duplicate
                    </span>
                    <span className="rounded-full bg-[#FDE5E4] px-2.5 py-0.5 text-[#8C1D1B]">
                      {stagedImport.invalidRows.length} invalid
                    </span>
                  </div>
                </div>

                {stagedImport.duplicateRows.length > 0 && (
                  <label className="flex items-center gap-2.5 text-xs font-semibold text-[#1D1628]">
                    <input
                      type="checkbox"
                      checked={includeDuplicates}
                      onChange={(e) => setIncludeDuplicates(e.target.checked)}
                      className="h-4 w-4 rounded border-[#DFD8C8] accent-[#6C3CE9]"
                    />
                    Include duplicate rows with fresh generated IDs (
                    {stagedImport.duplicateRows.length})
                  </label>
                )}

                <div className="w-full max-w-full max-h-72 overflow-x-auto overflow-y-auto rounded-2xl border border-[#DFD8C8] bg-white">
                  <table className="w-full min-w-[540px] border-collapse text-left text-xs">
                    <thead className="sticky top-0 bg-[#F3EFE4] text-[11px] font-bold text-[#544C63]">
                      <tr className="border-b border-[#DFD8C8]">
                        <th className="px-3 py-2.5">Row</th>
                        <th className="px-3 py-2.5">Status</th>
                        <th className="px-3 py-2.5">Prompt Preview</th>
                        <th className="px-3 py-2.5">Diagnostics</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#DFD8C8]/70">
                      {stagedImport.rows.map((row) => (
                        <tr key={row.rowNumber} className="align-top">
                          <td className="px-3 py-2.5 font-mono font-semibold text-[#544C63] tabular-nums">
                            #{row.rowNumber}
                          </td>
                          <td className="px-3 py-2.5 font-bold">
                            {row.status === 'valid' && (
                              <span className="text-[#116945]">Valid</span>
                            )}
                            {row.status === 'duplicate' && (
                              <span className="text-[#8A5A00]">Duplicate</span>
                            )}
                            {row.status === 'invalid' && (
                              <span className="text-[#8C1D1B]">Invalid</span>
                            )}
                          </td>
                          <td className="max-w-[260px] truncate px-3 py-2.5 font-medium text-[#1D1628]">
                            {row.rawPreview}
                          </td>
                          <td className="px-3 py-2.5 text-[#544C63]">
                            {row.status === 'valid' && 'Ready to import'}
                            {row.status === 'duplicate' && (row.duplicateReason ?? 'Duplicate')}
                            {row.status === 'invalid' && (
                              <div className="space-y-2">
                                <p>{row.errors.join(' · ')}</p>
                                {editingStageRow === row.rowNumber ? (
                                  <div className="space-y-2 rounded-xl border border-[#0F4C5C]/25 bg-[#FAF8F2] p-2.5">
                                    <input
                                      type="text"
                                      value={stageEditPrompt}
                                      onChange={(e) => setStageEditPrompt(e.target.value)}
                                      placeholder="Question prompt"
                                      className="w-full rounded-lg border border-[#DFD8C8] bg-white px-2.5 py-1.5 text-xs text-[#1D1628]"
                                    />
                                    <div className="grid grid-cols-2 gap-1.5">
                                      <input value={stageEditOptA} onChange={(e) => setStageEditOptA(e.target.value)} placeholder="Option A" className="rounded-lg border border-[#DFD8C8] bg-white px-2 py-1 text-xs" />
                                      <input value={stageEditOptB} onChange={(e) => setStageEditOptB(e.target.value)} placeholder="Option B" className="rounded-lg border border-[#DFD8C8] bg-white px-2 py-1 text-xs" />
                                      <input value={stageEditOptC} onChange={(e) => setStageEditOptC(e.target.value)} placeholder="Option C" className="rounded-lg border border-[#DFD8C8] bg-white px-2 py-1 text-xs" />
                                      <input value={stageEditOptD} onChange={(e) => setStageEditOptD(e.target.value)} placeholder="Option D" className="rounded-lg border border-[#DFD8C8] bg-white px-2 py-1 text-xs" />
                                    </div>
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      <select value={stageEditCorrect} onChange={(e) => setStageEditCorrect(e.target.value)} className="rounded-lg border border-[#DFD8C8] bg-white px-2 py-1 text-xs">
                                        <option value="a">Ans: A</option>
                                        <option value="b">Ans: B</option>
                                        <option value="c">Ans: C</option>
                                        <option value="d">Ans: D</option>
                                      </select>
                                      <input value={stageEditTimeSec} onChange={(e) => setStageEditTimeSec(e.target.value.replace(/[^0-9]/g, ''))} placeholder="Sec" className="w-16 rounded-lg border border-[#DFD8C8] bg-white px-2 py-1 text-xs" />
                                      <input value={stageEditPoints} onChange={(e) => setStageEditPoints(e.target.value.replace(/[^0-9]/g, ''))} placeholder="Pts" className="w-20 rounded-lg border border-[#DFD8C8] bg-white px-2 py-1 text-xs" />
                                      <Button type="button" size="sm" variant="primary" onClick={() => saveStageRowEdit(row.rowNumber)}>
                                        Fix Row
                                      </Button>
                                      <Button type="button" size="sm" variant="ghost" onClick={() => setEditingStageRow(null)}>
                                        Cancel
                                      </Button>
                                    </div>
                                  </div>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => openStageRowEditor(row)}
                                    className="font-bold text-[#0F4C5C] underline"
                                  >
                                    Edit &amp; Fix Row Inline
                                  </button>
                                )}
                              </div>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  <Button
                    variant="primary"
                    disabled={
                      stagedImport.validQuestions.length === 0 &&
                      (!includeDuplicates || stagedImport.duplicateRows.length === 0)
                    }
                    onClick={() => commitStagedImport('append')}
                  >
                    Confirm & Append Valid Questions
                  </Button>
                  <Button
                    variant="secondary"
                    disabled={
                      stagedImport.validQuestions.length === 0 &&
                      (!includeDuplicates || stagedImport.duplicateRows.length === 0)
                    }
                    onClick={() => commitStagedImport('replace')}
                  >
                    Replace Current Pack
                  </Button>
                  <Button
                    variant="ghost"
                    onClick={() => setStagedImport(null)}
                  >
                    Discard Stage
                  </Button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* SUB-VIEW 3: STUDENT PREVIEW */}
        {subView === 'preview' && previewQuestion && (
          <div className="mt-5 min-w-0 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={previewIndex <= 0}
                  onClick={() => setPreviewIndex((i) => Math.max(0, i - 1))}
                >
                  Previous
                </Button>
                <span className="font-mono text-xs font-bold text-[#1D1628] tabular-nums">
                  Question {previewIndex + 1} / {questions.length}
                </span>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={previewIndex >= questions.length - 1}
                  onClick={() => setPreviewIndex((i) => Math.min(questions.length - 1, i + 1))}
                >
                  Next
                </Button>
              </div>

              <label className="flex items-center gap-2 text-xs font-bold text-[#1D1628]">
                <input
                  type="checkbox"
                  checked={previewRevealAnswer}
                  onChange={(e) => setPreviewRevealAnswer(e.target.checked)}
                  className="h-4 w-4 accent-[#6C3CE9]"
                />
                Highlight answer key
              </label>
            </div>

            <div className="tactile-card min-w-0 rounded-3xl p-5 sm:p-8">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-bold text-[#544C63] tabular-nums">
                <span className="rounded-full border border-[#1D1628]/20 bg-[#FAF8F2] px-3 py-1">
                  Time limit: {previewQuestion.timeLimitSec}s
                </span>
                <span className="rounded-full border border-[#1D1628]/20 bg-[#FFF0D6] px-3 py-1 text-[#8A5A00]">
                  Base points: {previewQuestion.basePoints} pts
                </span>
              </div>

              <h3 className="mt-4 font-display text-xl font-extrabold leading-snug text-[#1D1628] sm:text-2xl">
                {previewQuestion.prompt || 'Untitled question prompt'}
              </h3>

              {(previewQuestion.questionType ?? 'MULTIPLE_CHOICE') === 'EXACT_MATCH' ? (
                <div className="mt-6 space-y-3 rounded-2xl border-2 border-[#1D1628] bg-[#FAF8F2] p-5">
                  <p className="text-xs font-bold text-[#544C63]">
                    Student blank-answer input preview
                  </p>
                  <input
                    type="text"
                    readOnly
                    value={previewRevealAnswer ? previewQuestion.correctOptionId : ''}
                    placeholder="Student types exact-match answer here…"
                    className="box-border w-full max-w-full rounded-xl border-2 border-[#1D1628] bg-white px-4 py-3 text-sm font-semibold text-[#1D1628] outline-none"
                  />
                  {previewRevealAnswer &&
                    previewQuestion.acceptedAnswers &&
                    previewQuestion.acceptedAnswers.length > 1 && (
                      <p className="text-xs font-bold text-[#116945]">
                        Accepted variants: {previewQuestion.acceptedAnswers.join(' · ')}
                      </p>
                    )}
                </div>
              ) : (
                <div className="mt-6 grid min-w-0 gap-3 sm:grid-cols-2">
                  {previewQuestion.options.map((opt) => {
                    const isCorrect = opt.optionId === previewQuestion.correctOptionId;
                    return (
                      <div
                        key={opt.optionId}
                        className={[
                          'answer-tile flex min-h-[54px] items-center gap-3.5 rounded-2xl p-4',
                          previewRevealAnswer && isCorrect ? 'answer-tile-correct' : '',
                        ].join(' ')}
                      >
                        <span
                          className={[
                            'grid h-9 w-9 shrink-0 place-items-center rounded-xl border-2 font-mono text-xs font-extrabold uppercase',
                            previewRevealAnswer && isCorrect
                              ? 'border-[#1D1628] bg-[#1FA971] text-white'
                              : 'border-[#1D1628] bg-[#FAF8F2] text-[#1D1628]',
                          ].join(' ')}
                        >
                          {opt.optionId}
                        </span>
                        <span className="min-w-0 break-words text-sm font-bold text-[#1D1628]">
                          {opt.label || '(Empty option)'}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}

              {previewRevealAnswer && previewQuestion.explanation && (
                <div className="mt-5 rounded-2xl border-2 border-[#1D1628] bg-[#EDE6FF] p-4 text-xs leading-relaxed text-[#1D1628]">
                  <p className="font-extrabold">Why this answer wins</p>
                  <p className="mt-1 font-medium text-[#544C63]">{previewQuestion.explanation}</p>
                </div>
              )}

              {!isQuestionEntryValid(previewQuestion) && (
                <div className="mt-4 flex items-center gap-2 text-xs font-bold text-[#8A5A00]">
                  <AlertTriangle className="h-4 w-4 shrink-0 text-[#F5B700]" />
                  <span>This question still has incomplete fields in the editor.</span>
                </div>
              )}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
