import { useEffect, useRef, useState } from "react";
import { api } from "../lib/api";
import { formatPercent } from "../lib/utils";
import type { Course, DirectoryUser, ProgressReportRow, Transcript, User } from "../types";
import { Button } from "./ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "./ui/card";

type Props = {
  token: string;
  user: User;
  courses: Course[];
  users: DirectoryUser[];
  progressRows: ProgressReportRow[];
  onRunAction: (action: () => Promise<unknown>, message: string) => Promise<void>;
};

function date(value?: string | null) {
  return value ? new Date(value).toLocaleString() : "-";
}

export function CertificationPage({ token, user, courses, users, progressRows, onRunAction }: Props) {
  const staff = user.role === "ADMIN" || user.role === "PROFESSOR";
  const [courseFilter, setCourseFilter] = useState("all");
  const [userId, setUserId] = useState(staff ? "" : user.id);
  const [transcript, setTranscript] = useState<Transcript | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [pendingId, setPendingId] = useState("");
  const [exporting, setExporting] = useState(false);
  const [revision, setRevision] = useState(0);
  const certifying = useRef(false);
  const rows = progressRows.filter((row) =>
    (!userId || row.user.id === userId) && (courseFilter === "all" || (courseFilter === "standalone" ? !row.course : row.course?.id === courseFilter))
  );

  useEffect(() => {
    let active = true;
    setTranscript(null);
    setError("");
    if (!userId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    api.transcript(token, userId).then((response) => {
      if (active) setTranscript(response.transcript);
    }).catch((failure) => {
      if (active) setError(failure instanceof Error ? failure.message : "Unable to load transcript");
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [token, userId, revision, progressRows]);

  async function certify(row: ProgressReportRow) {
    if (certifying.current || !window.confirm(`Certify that ${row.user.name} completed "${row.video.title}"? This records a permanent completion attestation.`)) return;
    certifying.current = true;
    setPendingId(row.id);
    try {
      await onRunAction(() => api.certifyProgress(token, row.id), "Completion certified");
      setRevision((value) => value + 1);
    } finally {
      certifying.current = false;
      setPendingId("");
    }
  }

  async function exportTranscript() {
    setExporting(true);
    setError("");
    try {
      const blob = await api.transcriptCsv(token, userId);
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `transcript-${userId}.csv`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Export failed");
    } finally {
      setExporting(false);
    }
  }

  return (
    <div className="space-y-5">
      {staff && (
        <Card>
          <CardHeader>
            <CardTitle>Certification queue</CardTitle>
            <p className="text-sm text-muted-foreground">Completion is automatic; certification is a manual staff attestation for each content item, not an accredited qualification.</p>
            <div className="flex flex-wrap gap-3">
              <label className="text-sm">Learner
                <select className="field mt-1" value={userId} onChange={(event) => setUserId(event.target.value)}>
                  <option value="">All learners</option>
                  {users.map((entry) => <option key={entry.id} value={entry.id}>{entry.name} ({entry.email})</option>)}
                </select>
              </label>
              <label className="text-sm">Course
                <select className="field mt-1" value={courseFilter} onChange={(event) => setCourseFilter(event.target.value)}>
                  <option value="all">All courses</option>
                  <option value="standalone">Standalone content</option>
                  {courses.filter((course) => !course.id.startsWith("standalone:")).map((course) => <option key={course.id} value={course.id}>{course.title}</option>)}
                </select>
              </label>
            </div>
          </CardHeader>
          <CardContent>
            <div className="overflow-x-auto rounded-md border">
              <table className="w-full min-w-[760px] text-left text-sm">
                <thead className="bg-muted"><tr>{["Learner", "Course / content", "Progress", "Status", "Actions"].map((header) => <th key={header} className="px-3 py-2">{header}</th>)}</tr></thead>
                <tbody className="divide-y">
                  {rows.map((row) => (
                    <tr key={row.id}>
                      <td className="px-3 py-2">{row.user.name}<p className="text-xs text-muted-foreground">{row.user.email}</p></td>
                      <td className="px-3 py-2">{row.video.title}<p className="text-xs text-muted-foreground">{row.course?.title ?? "Standalone content"}</p></td>
                      <td className="px-3 py-2">{formatPercent(row.percent)}</td>
                      <td className="px-3 py-2">
                        {row.certification ? "Certified" : row.canCertify ? "Ready to certify" : "Evidence pending"}
                        {row.certification && <p className="text-xs text-muted-foreground">{row.certification.issuedByName} · {date(row.certification.issuedAt)}</p>}
                      </td>
                      <td className="px-3 py-2">
                        <div className="flex gap-2">
                          {!row.certification && <Button size="sm" disabled={!row.canCertify || !!pendingId} onClick={() => { void certify(row); }}>{pendingId === row.id ? "Certifying..." : "Certify"}</Button>}
                          <Button variant="outline" size="sm" onClick={() => setUserId(row.user.id)}>Transcript</Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {rows.length === 0 && <p className="mt-3 text-sm text-muted-foreground">No tracked progress for these filters.</p>}
          </CardContent>
        </Card>
      )}
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <CardTitle>{staff ? "Learner transcript" : "My transcript"}</CardTitle>
            <Button variant="outline" disabled={!userId || loading || exporting || !transcript} onClick={() => { void exportTranscript(); }}>{exporting ? "Exporting..." : "Export CSV"}</Button>
          </div>
          <p className="text-sm text-muted-foreground">Recorded learning activity and staff-issued attestations. Unstarted assignments have no activity record yet.</p>
        </CardHeader>
        <CardContent className="space-y-4">
          {!userId && <p className="text-sm">Select a learner or click Transcript in the queue.</p>}
          {loading && userId && <p role="status" className="text-sm">Loading transcript...</p>}
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          {transcript && (
            <>
              <p className="text-sm font-semibold">{transcript.user.name} · {transcript.user.email}</p>
              <div className="overflow-x-auto rounded-md border">
                <table className="w-full min-w-[640px] text-left text-sm">
                  <thead className="bg-muted"><tr>{["Content", "Course", "Progress", "Status", "Updated"].map((header) => <th key={header} className="px-3 py-2">{header}</th>)}</tr></thead>
                  <tbody className="divide-y">
                    {transcript.progress.map((row) => (
                      <tr key={row.id}>
                        <td className="px-3 py-2">{row.video.title}</td>
                        <td className="px-3 py-2">{row.course?.title ?? "Standalone content"}</td>
                        <td className="px-3 py-2">{formatPercent(row.percent)}</td>
                        <td className="px-3 py-2">{row.certification ? "Certified" : row.completed ? "Awaiting certification" : "In progress"}</td>
                        <td className="px-3 py-2">{date(row.updatedAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {transcript.progress.length === 0 && <p className="text-sm text-muted-foreground">No learning activity recorded.</p>}
              <h3 className="font-semibold">Issued attestations</h3>
              {transcript.certifications.map((certificate) => (
                <div key={certificate.id} className="rounded-md border p-3 text-sm">
                  <p className="font-semibold">{certificate.contentTitle} · {formatPercent(certificate.percent)}</p>
                  <p>{certificate.courseTitle ?? "Standalone content"}</p>
                  <p>Certified by {certificate.issuedByName} on {date(certificate.issuedAt)}</p>
                  <p className="break-all text-xs text-muted-foreground">Certificate ID: {certificate.id}</p>
                </div>
              ))}
              {transcript.certifications.length === 0 && <p className="text-sm text-muted-foreground">No attestations issued yet.</p>}
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
