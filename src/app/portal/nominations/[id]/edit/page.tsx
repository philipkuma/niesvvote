import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getOrg, requireMember } from "@/lib/request";
import { currentElection, phases, positions } from "@/lib/elections";
import { canEditOnline, formForMember, prefillValue } from "@/lib/nominations";
import { memberError } from "@/lib/messages";
import { saveOnlineDraft } from "../../../actions";
import { DraftAutosave } from "@/components/DraftAutosave";

export const dynamic = "force-dynamic";

export default async function EditDraft({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ e?: string; ok?: string }> }) {
  const { id } = await params;
  const { e: errCode, ok } = await searchParams;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const org = await getOrg();
  const m = await requireMember(`/portal/nominations/${id}/edit`);
  const form = await formForMember(org.id, m.id, id);
  const e = await currentElection(org.id);
  if (!form || !e) notFound();
  const ph = await phases(org.id, e.id);
  const pos = (await positions(org.id, e.id)).find((p) => p.id === form.position_id)!;
  if (!canEditOnline(form, pos, ph)) redirect(`/portal/nominations/${form.id}`);
  const data = form.draft_data as Record<string, string | boolean>;
  const err = memberError(errCode);

  return (
    <>
      <Link className="back" href={`/portal/nominations/${form.id}`}>Back to form {form.serial_no}</Link>
      <h1>Nomination form: {pos.title}</h1>
      <p className="muted">Serial no. <span className="mono">{form.serial_no}</span>. Your answers save as you type. Nothing is sent to your sponsors
        until you submit from the form page. Fields marked * are required.</p>
      {err && <div className="alert bad" role="alert">{err}</div>}
      {ok && <div className="alert ok" role="status">Draft saved.</div>}
      <DraftAutosave formElementId="draft-form" formId={form.id} serverUpdatedAt={new Date(form.updated_at).toISOString()}
        signInHref={`/login?next=${encodeURIComponent(`/portal/nominations/${form.id}/edit`)}`} />
      <form action={saveOnlineDraft} id="draft-form">
        <input type="hidden" name="form_id" value={form.id} />
        {e.nomination_form.sections.map((s) => (
          <fieldset key={s.key}>
            <legend>{s.title}</legend>
            {s.note && <p className="small muted">{s.note}</p>}
            {s.fields.map((f) => {
              const id = `f_${f.key}`;
              const saved = data[f.key];
              const value = saved !== undefined ? String(saved) : f.prefill ? prefillValue(f.prefill, m) : "";
              if (f.type === "checkbox") {
                return (
                  <label className="check" key={f.key} htmlFor={id}>
                    <input id={id} name={f.key} type="checkbox" defaultChecked={saved === true} />
                    <span>{f.label}{f.required && " *"}</span>
                  </label>
                );
              }
              return (
                <div key={f.key}>
                  <label htmlFor={id}>{f.label}{f.required && " *"}</label>
                  {f.type === "textarea" ? (
                    <textarea id={id} name={f.key} defaultValue={value} maxLength={4000} />
                  ) : f.type === "select" ? (
                    <select id={id} name={f.key} defaultValue={value}>
                      <option value="">Select…</option>
                      {(f.options ?? []).map((o) => <option key={o} value={o}>{o}</option>)}
                    </select>
                  ) : (
                    <input id={id} name={f.key} type={f.type} defaultValue={value} readOnly={f.readonly} maxLength={300} />
                  )}
                </div>
              );
            })}
          </fieldset>
        ))}
        <div className="actions">
          <button className="btn primary" type="submit">Save and close</button>
          <Link className="btn secondary" href={`/portal/nominations/${form.id}`}>Back to form summary</Link>
        </div>
      </form>
    </>
  );
}
