import {
  AlertTriangle,
  CheckCircle2,
  Database,
  Plus,
  Trash2,
  Pencil,
  RefreshCw,
  Search,
  ToggleLeft,
  ToggleRight,
  Upload,
  XCircle,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { StudentRegistryRecord } from '../../contracts/api';
import { NimbusApiClient } from '../../lib/api-client';
import { stageStudentRosterImport, type StagedRosterImportResult } from '../../lib/roster';
import { Button } from '../ui/Button';

export function StudentRegistryWorkspace({ api }: { readonly api?: NimbusApiClient | null }) {
  const client = useMemo(() => api ?? new NimbusApiClient(), [api]);
  const fileRef = useRef<HTMLInputElement>(null);

  const [query, setQuery] = useState('');
  const [branchFilter, setBranchFilter] = useState('');
  const [sectionFilter, setSectionFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');

  const [rows, setRows] = useState<readonly StudentRegistryRecord[]>([]);
  const [totalCount, setTotalCount] = useState<number>(0);
  const [activeCount, setActiveCount] = useState<number>(0);
  const [branches, setBranches] = useState<readonly string[]>([]);
  const [sections, setSections] = useState<readonly string[]>([]);

  const [staged, setStaged] = useState<StagedRosterImportResult | null>(null);
  const [showDiagnostics, setShowDiagnostics] = useState(false);
  const [busy, setBusy] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [editingStudent, setEditingStudent] = useState<StudentRegistryRecord | null>(null);
  const [editForm, setEditForm] = useState({ fullName: '', rollNumber: '', branch: '', section: '' });
  const [savingEdit, setSavingEdit] = useState(false);
  const [showAddStudent, setShowAddStudent] = useState(false);
  const [newStudent, setNewStudent] = useState({ studentId: '', fullName: '', rollNumber: '', branch: '', section: '' });
  const [savingNewStudent, setSavingNewStudent] = useState(false);
  const [bulkAction, setBulkAction] = useState<'deactivate' | 'delete' | null>(null);
  const [bulkConfirmation, setBulkConfirmation] = useState('');
  const [bulkBusy, setBulkBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const loadStudents = useCallback(
    async (signal?: AbortSignal) => {
      setBusy(true);
      setError('');
      try {
        const result = await client.listStudents(
          {
            q: query.trim() || undefined,
            branch: branchFilter || undefined,
            section: sectionFilter || undefined,
            status: statusFilter,
          },
          signal,
        );
        if (signal?.aborted) return;
        setRows(result.students);
        setTotalCount(result.total ?? result.students.length);
        setActiveCount(
          result.activeTotal ?? result.students.filter((student) => student.isActive).length,
        );
        if (result.branches) setBranches(result.branches);
        if (result.sections) setSections(result.sections);
      } catch (err) {
        if ((err instanceof DOMException && err.name === 'AbortError') || signal?.aborted) {
          return;
        }
        setError(err instanceof Error ? err.message : 'Student registry query failed.');
      } finally {
        if (!signal?.aborted) setBusy(false);
      }
    },
    [client, query, branchFilter, sectionFilter, statusFilter],
  );

  useEffect(() => {
    const controller = new AbortController();
    const delayMs = query.trim().length > 0 ? 220 : 0;
    const timerId = window.setTimeout(() => {
      void loadStudents(controller.signal);
    }, delayMs);
    return () => {
      window.clearTimeout(timerId);
      controller.abort();
    };
  }, [loadStudents, query]);

  async function chooseFile(file?: File): Promise<void> {
    if (!file) return;
    setError('');
    setMessage('');
    setStaged(null);
    setShowDiagnostics(false);
    try {
      const lower = file.name.toLowerCase();
      const result = await stageStudentRosterImport({
        fileName: file.name,
        ...(lower.endsWith('.xlsx')
          ? { arrayBuffer: await file.arrayBuffer() }
          : { textContent: await file.text() }),
      });
      setStaged(result);
      if (result.invalidRows.length > 0 || result.duplicateRows.length > 0) {
        setShowDiagnostics(true);
      }
      setMessage(
        `Staged ${result.validEntries.length} valid student rows from ${file.name}. Review diagnostics before committing to the permanent registry.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not read this roster file.');
    }
  }

  async function importRoster(): Promise<void> {
    if (!staged?.validEntries.length) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const result = await client.importStudents(staged.validEntries);
      setMessage(
        `Registry updated: ${result.result.insertedRows} added, ${result.result.updatedRows} updated, ${result.result.skippedRows} skipped.`,
      );
      setStaged(null);
      setShowDiagnostics(false);
      await loadStudents();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Student import failed.');
    } finally {
      setBusy(false);
    }
  }

  async function toggleStatus(student: StudentRegistryRecord): Promise<void> {
    setTogglingId(student.studentId);
    setError('');
    try {
      const res = await client.setStudentStatus(student.studentId, !student.isActive);
      setRows((prev) =>
        prev.map((row) => (row.studentId === student.studentId ? res.student : row)),
      );
      setActiveCount((prev) => (res.student.isActive ? prev + 1 : Math.max(0, prev - 1)));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update student status.');
    } finally {
      setTogglingId(null);
    }
  }

  function beginEdit(student: StudentRegistryRecord): void {
    setEditingStudent(student);
    setEditForm({ fullName: student.fullName, rollNumber: student.rollNumber ?? '', branch: student.branch ?? '', section: student.section ?? '' });
    setError(''); setMessage('');
  }

  async function saveStudentEdit(): Promise<void> {
    if (!editingStudent) return;
    setSavingEdit(true); setError(''); setMessage('');
    try {
      const result = await client.updateStudentDetails(editingStudent.studentId, editForm);
      setRows((current) => current.map((row) => row.studentId === editingStudent.studentId ? result.student : row));
      setEditingStudent(null);
      setMessage(`Updated details for ${result.student.studentId}. Student ID remains unchanged.`);
      await loadStudents();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update student details.');
    } finally { setSavingEdit(false); }
  }

  async function addStudent(): Promise<void> {
    setSavingNewStudent(true); setError(''); setMessage('');
    try {
      const result = await client.createStudent(newStudent);
      setShowAddStudent(false);
      setNewStudent({ studentId: '', fullName: '', rollNumber: '', branch: '', section: '' });
      setMessage(`Added ${result.student.studentId} to the permanent Student Registry.`);
      await loadStudents();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not add student.');
    } finally { setSavingNewStudent(false); }
  }

  async function runBulkAction(): Promise<void> {
    if (!bulkAction) return;
    const expected = bulkAction === 'delete' ? 'DELETE STUDENTS' : 'DEACTIVATE STUDENTS';
    if (bulkConfirmation !== expected) return;
    setBulkBusy(true); setError(''); setMessage('');
    try {
      const result = await client.bulkManageStudents(bulkAction, bulkConfirmation);
      setMessage(bulkAction === 'delete'
        ? `Permanently deleted ${result.affectedRows} student records. Import history and match archives were preserved.`
        : `Deactivated ${result.affectedRows} active student records. They can be reactivated later.`);
      setBulkAction(null); setBulkConfirmation('');
      setStatusFilter('all'); setQuery(''); setBranchFilter(''); setSectionFilter('');
      await loadStudents();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Bulk Student Registry operation failed.');
    } finally { setBulkBusy(false); }
  }

  return (
    <section className="min-w-0 space-y-6">
      {/* Header & KPI Strip */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <p className="text-[11px] font-bold tracking-[0.18em] text-[#6C3CE9] uppercase">
            Cloudflare D1 Directory
          </p>
          <h2 className="mt-1 font-display text-2xl font-bold text-[#1D1628]">
            Permanent Student Registry
          </h2>
          <p className="mt-1 text-xs text-[#544C63]">
            Maintain the permanent campus directory.{' '}
            <strong className="text-[#1D1628]">Student ID</strong> (7-character campus ID) and{' '}
            <strong className="text-[#1D1628]">Class Roll Number</strong> are stored strictly as
            separate fields.
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-start gap-2 sm:justify-end">
          <Button type="button" size="sm" variant="primary" onClick={() => { setShowAddStudent(true); setError(''); setMessage(''); }} leftIcon={<Plus className="h-4 w-4" />}>Add Student</Button>
          <Button type="button" size="sm" variant="secondary" disabled={busy || totalCount === 0} onClick={() => { setBulkAction('deactivate'); setBulkConfirmation(''); }}>Deactivate All</Button>
          <Button type="button" size="sm" variant="danger" disabled={busy || totalCount === 0} onClick={() => { setBulkAction('delete'); setBulkConfirmation(''); }} leftIcon={<Trash2 className="h-4 w-4" />}>Delete All</Button>
          <div className="calm-panel rounded-xl px-4 py-2 text-right">
            <p className="text-[10px] font-bold uppercase tracking-wider text-[#544C63]">Total</p>
            <p className="font-mono text-lg font-bold text-[#1D1628] tabular-nums">{totalCount}</p>
          </div>
          <div className="calm-panel rounded-xl px-4 py-2 text-right">
            <p className="text-[10px] font-bold uppercase tracking-wider text-[#544C63]">Active</p>
            <p className="font-mono text-lg font-bold text-[#1FA971] tabular-nums">
              {activeCount}
            </p>
          </div>
        </div>
      </div>

      {message && (
        <p
          role="status"
          className="rounded-xl border border-[#1FA971]/40 bg-[#DDF7EB] px-4 py-3 text-xs font-bold text-[#116944]"
        >
          {message}
        </p>
      )}
      {error && (
        <div
          role="alert"
          className="space-y-1 rounded-xl border border-[#E64946]/40 bg-[#FDE5E4] px-4 py-3 text-xs text-[#B32624]"
        >
          <p className="font-bold">{error}</p>
          {error.toLowerCase().includes('provisioned') && (
            <p className="font-medium text-[#8C1D1B]">
              Local D1 note: apply D1 migrations locally with <code className="font-mono">npx wrangler d1 migrations apply nimbus-students --local</code> inside <code className="font-mono">worker/</code>.
            </p>
          )}
        </div>
      )}

      {/* Staged Import Card */}
      <div className="calm-panel space-y-4 rounded-2xl p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h3 className="flex items-center gap-2 font-display text-base font-bold text-[#1D1628]">
              <Database className="h-4 w-4 text-[#6C3CE9]" />
              Import Campus Roster (CSV, XLSX, JSON)
            </h3>
            <p className="mt-0.5 text-xs text-[#544C63]">
              Maps <code className="rounded bg-[#F3EFE4] px-1 font-mono text-[#1D1628]">IDNO / Student ID</code> strictly to{' '}
              <code className="rounded bg-[#F3EFE4] px-1 font-mono text-[#1D1628]">studentId</code> and{' '}
              <code className="rounded bg-[#F3EFE4] px-1 font-mono text-[#1D1628]">RNO / Roll Number</code> to{' '}
              <code className="rounded bg-[#F3EFE4] px-1 font-mono text-[#1D1628]">rollNumber</code>.
            </p>
          </div>
          <input
            ref={fileRef}
            type="file"
            accept=".csv,.xlsx,.json"
            className="hidden"
            onChange={(event) => {
              void chooseFile(event.target.files?.[0]);
              event.target.value = '';
            }}
          />
          <Button
            type="button"
            variant="secondary"
            onClick={() => fileRef.current?.click()}
            leftIcon={<Upload className="h-4 w-4" />}
          >
            Select Roster File
          </Button>
        </div>

        {staged && (
          <div className="calm-subpanel space-y-3 rounded-xl p-4">
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              <div className="rounded-xl border border-[#DFD8C8] bg-white px-3 py-2">
                <p className="text-[10px] font-bold uppercase text-[#544C63]">Parsed Rows</p>
                <p className="font-mono text-base font-bold text-[#1D1628] tabular-nums">
                  {staged.totalDataRows}
                </p>
              </div>
              <div className="rounded-xl border border-[#1FA971]/35 bg-[#DDF7EB] px-3 py-2">
                <p className="text-[10px] font-bold uppercase text-[#116944]">Valid</p>
                <p className="font-mono text-base font-bold text-[#116944] tabular-nums">
                  {staged.validEntries.length}
                </p>
              </div>
              <div className="rounded-xl border border-[#F5B700]/50 bg-[#FFF0D6] px-3 py-2">
                <p className="text-[10px] font-bold uppercase text-[#8F6500]">Duplicates</p>
                <p className="font-mono text-base font-bold text-[#8F6500] tabular-nums">
                  {staged.duplicateRows.length}
                </p>
              </div>
              <div className="rounded-xl border border-[#E64946]/35 bg-[#FDE5E4] px-3 py-2">
                <p className="text-[10px] font-bold uppercase text-[#B32624]">Invalid</p>
                <p className="font-mono text-base font-bold text-[#B32624] tabular-nums">
                  {staged.invalidRows.length}
                </p>
              </div>
            </div>

            {(staged.invalidRows.length > 0 || staged.duplicateRows.length > 0) && (
              <div>
                <button
                  type="button"
                  onClick={() => setShowDiagnostics((prev) => !prev)}
                  className="text-xs font-bold text-[#6C3CE9] underline underline-offset-4"
                >
                  {showDiagnostics ? 'Hide row diagnostics' : 'Show invalid & duplicate row diagnostics'}
                </button>
                {showDiagnostics && (
                  <div className="mt-2 max-h-48 space-y-1.5 overflow-y-auto rounded-xl border border-[#DFD8C8] bg-white p-3 text-[11px]">
                    {[...staged.invalidRows, ...staged.duplicateRows].map((diag, idx) => (
                      <div key={`${diag.rowNumber}-${idx}`} className="flex items-start gap-2">
                        {diag.status === 'invalid' ? (
                          <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#E64946]" />
                        ) : (
                          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#F5B700]" />
                        )}
                        <span className="text-[#544C63]">
                          <strong className="font-mono text-[#1D1628]">Row {diag.rowNumber}:</strong>{' '}
                          {diag.errors.join('; ')}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2.5 pt-1">
              <Button
                type="button"
                variant="primary"
                loading={busy}
                disabled={busy || staged.validEntries.length === 0}
                onClick={() => void importRoster()}
                leftIcon={<CheckCircle2 className="h-4 w-4" />}
              >
                Import {staged.validEntries.length} Valid Students
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setStaged(null)}
              >
                Discard Staged File
              </Button>
            </div>
          </div>
        )}
      </div>

      {/* Directory Search & Filter */}
      <div className="calm-panel space-y-4 rounded-2xl p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="font-display text-base font-bold text-[#1D1628]">Student Directory</h3>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            loading={busy}
            onClick={() => void loadStudents()}
            leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
          >
            Refresh
          </Button>
        </div>

        <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
          <div className="relative min-w-0 sm:col-span-2">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[#544C63]" />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') void loadStudents();
              }}
              placeholder="Search Student ID, full name, or roll number…"
              className="min-h-10 w-full max-w-full box-border rounded-xl border border-[#DFD8C8] bg-[#FAF8F2] py-2 pr-3 pl-9 text-xs text-[#1D1628] placeholder:text-[#544C63]/60 outline-none focus:border-[#6C3CE9]"
            />
          </div>

          <select
            value={branchFilter}
            onChange={(e) => setBranchFilter(e.target.value)}
            aria-label="Filter by branch"
            className="min-h-10 w-full max-w-full box-border rounded-xl border border-[#DFD8C8] bg-[#FAF8F2] px-3 py-2 text-xs font-medium text-[#1D1628] outline-none focus:border-[#6C3CE9]"
          >
            <option value="">All Branches</option>
            {branches.map((b) => (
              <option key={b} value={b}>
                {b}
              </option>
            ))}
          </select>

          <select
            value={sectionFilter}
            onChange={(e) => setSectionFilter(e.target.value)}
            aria-label="Filter by section"
            className="min-h-10 w-full max-w-full box-border rounded-xl border border-[#DFD8C8] bg-[#FAF8F2] px-3 py-2 text-xs font-medium text-[#1D1628] outline-none focus:border-[#6C3CE9]"
          >
            <option value="">All Sections</option>
            {sections.map((s) => (
              <option key={s} value={s}>
                Section {s}
              </option>
            ))}
          </select>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}
            aria-label="Filter by status"
            className="min-h-10 w-full max-w-full box-border rounded-xl border border-[#DFD8C8] bg-[#FAF8F2] px-3 py-2 text-xs font-medium text-[#1D1628] outline-none focus:border-[#6C3CE9]"
          >
            <option value="all">All Statuses</option>
            <option value="active">Active Only</option>
            <option value="inactive">Inactive Only</option>
          </select>
        </div>

        <div className="overflow-x-auto rounded-xl border border-[#DFD8C8] bg-white">
          <table className="w-full min-w-[620px] text-left text-xs">
            <thead className="border-b border-[#DFD8C8] bg-[#FAF8F2] text-[10px] font-bold uppercase tracking-wider text-[#544C63]">
              <tr>
                <th className="px-3.5 py-2.5">Student ID</th>
                <th className="px-3.5 py-2.5">Full Name</th>
                <th className="px-3.5 py-2.5">Class Roll No.</th>
                <th className="px-3.5 py-2.5">Branch / Section</th>
                <th className="px-3.5 py-2.5">Status</th>
                <th className="px-3.5 py-2.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#DFD8C8]/70 text-[#1D1628]">
              {rows.map((row) => (
                <tr key={row.studentId} className="hover:bg-[#FAF8F2]">
                  <td className="px-3.5 py-2.5 font-mono font-bold text-[#6C3CE9]">
                    {row.studentId}
                  </td>
                  <td className="px-3.5 py-2.5 font-semibold text-[#1D1628]">{row.fullName}</td>
                  <td className="px-3.5 py-2.5 font-mono text-[#544C63]">
                    {row.rollNumber || '—'}
                  </td>
                  <td className="px-3.5 py-2.5 text-[#544C63]">
                    {[row.branch, row.section].filter(Boolean).join(' / ') || '—'}
                  </td>
                  <td className="px-3.5 py-2.5">
                    <span
                      className={
                        row.isActive
                          ? 'font-bold text-[#116944]'
                          : 'font-semibold text-[#544C63]'
                      }
                    >
                      {row.isActive ? 'Active' : 'Inactive'}
                    </span>
                  </td>
                  <td className="px-3.5 py-2.5 text-right">
                    <div className="inline-flex items-center gap-1.5">
                    <button type="button" onClick={() => beginEdit(row)}
                      className="inline-flex min-h-8 items-center gap-1 rounded-lg border border-[#DFD8C8] bg-[#FAF8F2] px-2.5 py-1 text-[11px] font-bold text-[#6C3CE9] hover:border-[#6C3CE9]">
                      <Pencil className="h-3.5 w-3.5" /> Edit
                    </button>
                    <button
                      type="button"
                      disabled={togglingId === row.studentId}
                      onClick={() => void toggleStatus(row)}
                      className="inline-flex min-h-8 items-center gap-1.5 rounded-lg border border-[#DFD8C8] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#1D1628] transition-colors hover:border-[#1D1628] disabled:opacity-50"
                    >
                      {row.isActive ? (
                        <>
                          <ToggleRight className="h-3.5 w-3.5 text-[#1FA971]" />
                          Deactivate
                        </>
                      ) : (
                        <>
                          <ToggleLeft className="h-3.5 w-3.5 text-[#544C63]" />
                          Activate
                        </>
                      )}
                    </button>
                    </div>
                  </td>
                </tr>
              ))}

              {rows.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-xs text-[#544C63]">
                    {busy
                      ? 'Loading permanent student registry…'
                      : 'No student records match your filters. Import a CSV, XLSX, or JSON campus roster above.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {showAddStudent && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#1D1628]/55 p-4" role="dialog" aria-modal="true" aria-labelledby="add-student-title">
          <div className="calm-panel w-full max-w-lg space-y-4 rounded-2xl border-2 border-[#1D1628] p-5 shadow-xl">
            <div><h3 id="add-student-title" className="text-lg font-bold text-[#1D1628]">Add Student Manually</h3><p className="mt-1 text-xs text-[#544C63]">Student ID is the permanent unique identifier and cannot be changed later.</p></div>
            <div className="grid gap-3 sm:grid-cols-2">
              {([['studentId','Student ID'],['fullName','Full name'],['rollNumber','Class roll number'],['branch','Branch'],['section','Section']] as const).map(([field,label]) => (
                <label key={field} className="space-y-1 text-xs font-semibold text-[#1D1628]">{label}
                  <input required={field === 'studentId' || field === 'fullName'} value={newStudent[field]} onChange={(event) => setNewStudent((current) => ({ ...current, [field]: event.target.value }))} className="min-h-10 w-full box-border rounded-xl border border-[#DFD8C8] bg-[#FAF8F2] px-3 py-2 text-sm text-[#1D1628] outline-none focus:border-[#6C3CE9]" />
                </label>
              ))}
            </div>
            <p className="text-[11px] text-[#544C63]">Student ID: 7 digits, or O/N/S/R followed by 6 digits. Roll number is stored separately.</p>
            <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={() => setShowAddStudent(false)}>Cancel</Button><Button type="button" loading={savingNewStudent} disabled={savingNewStudent || !newStudent.studentId.trim() || !newStudent.fullName.trim()} onClick={() => void addStudent()}>Save Student</Button></div>
          </div>
        </div>
      )}
      {bulkAction && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#1D1628]/55 p-4" role="alertdialog" aria-modal="true" aria-labelledby="bulk-student-title">
          <div className="calm-panel w-full max-w-lg space-y-4 rounded-2xl border-2 border-[#1D1628] p-5 shadow-xl">
            <h3 id="bulk-student-title" className="text-lg font-bold text-[#1D1628]">{bulkAction === 'delete' ? 'Permanently delete all students?' : 'Deactivate all active students?'}</h3>
            <p className="text-sm text-[#544C63]">{bulkAction === 'delete'
              ? `This permanently removes all ${totalCount} student records from D1. Import history and existing match results/archives are not deleted. Students using Permanent Registry verification cannot join until their records are re-added.`
              : 'This deactivates all currently active student records. Records remain in D1 and can be reactivated later. Existing match results and archives are unaffected.'}</p>
            <label className="block space-y-1 text-xs font-semibold text-[#1D1628]">Type <strong className="font-mono text-[#B32624]">{bulkAction === 'delete' ? 'DELETE STUDENTS' : 'DEACTIVATE STUDENTS'}</strong> to confirm
              <input value={bulkConfirmation} onChange={(event) => setBulkConfirmation(event.target.value)} className="min-h-10 w-full box-border rounded-xl border border-[#DFD8C8] bg-[#FAF8F2] px-3 py-2 text-sm text-[#1D1628] outline-none focus:border-[#E64946]" />
            </label>
            <div className="flex justify-end gap-2"><Button type="button" variant="ghost" disabled={bulkBusy} onClick={() => { setBulkAction(null); setBulkConfirmation(''); }}>Cancel</Button><Button type="button" variant="danger" loading={bulkBusy} disabled={bulkBusy || bulkConfirmation !== (bulkAction === 'delete' ? 'DELETE STUDENTS' : 'DEACTIVATE STUDENTS')} onClick={() => void runBulkAction()}>{bulkAction === 'delete' ? 'Permanently Delete All' : 'Deactivate All'}</Button></div>
          </div>
        </div>
      )}
      {editingStudent && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#1D1628]/55 p-4" role="dialog" aria-modal="true" aria-labelledby="edit-student-title">
          <div className="calm-panel w-full max-w-lg space-y-4 rounded-2xl border-2 border-[#1D1628] p-5 shadow-xl">
            <div><h3 id="edit-student-title" className="text-lg font-bold text-[#1D1628]">Edit student details</h3>
              <p className="mt-1 text-xs text-[#544C63]">Student ID <strong className="font-mono text-[#6C3CE9]">{editingStudent.studentId}</strong> is permanent and cannot be changed here.</p></div>
            <div className="grid gap-3 sm:grid-cols-2">
              {([['fullName','Full name',true],['rollNumber','Class roll number',false],['branch','Branch',false],['section','Section',false]] as const).map(([field,label,required]) => (
                <label key={field} className="space-y-1 text-xs font-semibold text-[#1D1628]">{label}
                  <input required={required} value={editForm[field]} onChange={(event) => setEditForm((current) => ({ ...current, [field]: event.target.value }))}
                    className="min-h-10 w-full box-border rounded-xl border border-[#DFD8C8] bg-[#FAF8F2] px-3 py-2 text-sm text-[#1D1628] outline-none focus:border-[#6C3CE9]" />
                </label>
              ))}
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" onClick={() => setEditingStudent(null)}>Cancel</Button>
              <Button type="button" loading={savingEdit} disabled={savingEdit || !editForm.fullName.trim()} onClick={() => void saveStudentEdit()}>Save changes</Button>
            </div>
          </div>
        </div>
      )}

    </section>
  );
}
