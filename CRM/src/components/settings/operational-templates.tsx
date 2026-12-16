"use client"

import { useEffect, useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { events, seedTemplates, type Audience, type Language, type Template } from '@/lib/operational-messages/registry'
import { parseTemplate, renderTemplate, selectTemplate, templateVariables, variables } from '@/lib/operational-messages/render'

const api = '/api/operational-messages'
const inputClass = 'w-full min-w-0 rounded-md border bg-background px-2 py-1.5'
type Draft = { request_id: string; template_key: string; template_version: number; body: string; created_at: string }
type History = { version: number; definition: Template; created_at: string }
type View = 'settings' | 'inbox' | 'vendor'
const quoteEvents = ['quote.ready', 'quote.confirmed']

async function fetchJson(path: string, payload?: object, signal?: AbortSignal) {
  const response = await fetch(path, payload ? { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload), signal } : { cache: 'no-store', signal })
  const data = await response.json()
  if (!response.ok) throw new Error(data.error || 'Request failed.')
  return data
}

export function OperationalTemplates({ mode = 'settings', conversationId }: { mode?: View; conversationId?: string }) {
  const [catalog, setCatalog] = useState<Template[]>([])
  const [drafts, setDrafts] = useState<Draft[]>([])
  const [available, setAvailable] = useState(false)
  const [canEdit, setCanEdit] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [generation, setGeneration] = useState(0)
  const [open, setOpen] = useState(mode === 'settings')
  const query = conversationId ? '?conversation=' + encodeURIComponent(conversationId) : mode === 'vendor' ? '?vendorDrafts' : ''
  useEffect(() => {
    if (!open) return
    const controller = new AbortController()
    void fetchJson(api + query, undefined, controller.signal).then((data) => {
      setCatalog(data.templates)
      setDrafts(data.drafts)
      setCanEdit(data.canEdit)
      setAvailable(true)
      setLoadError('')
    }).catch((error: Error) => {
      if (!controller.signal.aborted) {
        setCatalog(mode === 'settings' ? seedTemplates : [])
        setDrafts([])
        setCanEdit(false)
        setAvailable(false)
        setLoadError(error.message)
      }
    })
    return () => controller.abort()
  }, [query, generation, open, mode])

  if (!open) return (
    <Button type="button" variant="outline" size="sm" onClick={() => setOpen(true)}>
      {mode === 'vendor' ? 'Vendor RFQ drafts' : 'Message drafts'}
    </Button>
  )
  return (
    <section className="min-w-0 space-y-3 rounded-lg border bg-card p-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">{mode === 'vendor' ? 'Vendor RFQ drafts' : 'Message drafts'}</h3>
        {mode !== 'settings' && <Button type="button" variant="ghost" size="sm" onClick={() => setOpen(false)}>Close</Button>}
      </div>
      <p className="text-muted-foreground">Prepare and review drafts. This workspace does not send messages.</p>
      {loadError && <p role="alert" className="text-destructive">{loadError} {mode === 'settings' && 'Built-in templates are available for sample previews.'}</p>}
      {!available && !loadError && <p role="status">Loading templates…</p>}
      {mode === 'settings' && catalog.length > 0 &&
        <TemplateEditor catalog={catalog} canEdit={canEdit} onSaved={() => setGeneration((n) => n + 1)} />}
      {mode === 'settings' && available && <OperationalTemplates mode="vendor" />}
      {mode !== 'settings' && available &&
        <DraftEditor key={query} catalog={catalog} mode={mode} conversationId={conversationId}
          onSaved={() => setGeneration((n) => n + 1)} />}
      {mode !== 'settings' && drafts.length > 0 && (
        <details>
          <summary>Saved drafts ({drafts.length})</summary>
          <ul className="mt-2 max-h-44 space-y-2 overflow-auto">
            {drafts.map((draft) => <li key={draft.request_id} className="rounded border p-2">
              <div className="text-muted-foreground">{draft.template_key} · v{draft.template_version} · {new Date(draft.created_at).toLocaleString()}</div>
              <p className="whitespace-pre-wrap break-words">{draft.body}</p>
            </li>)}
          </ul>
        </details>
      )}
    </section>
  )
}

function TemplateEditor({ catalog, canEdit, onSaved }: { catalog: Template[]; canEdit: boolean; onSaved: () => void }) {
  const [search, setSearch] = useState('')
  const [audience, setAudience] = useState<Audience | ''>('')
  const [language, setLanguage] = useState<Language | ''>('')
  const [status, setStatus] = useState('')
  const [channel, setChannel] = useState('')
  const [eventFilter, setEventFilter] = useState('')
  const [edit, setEdit] = useState<{ template: Template; expectedVersion: number | null }>()
  const [values, setValues] = useState<Record<string, string>>({})
  const [preview, setPreview] = useState('')
  const [notice, setNotice] = useState('')
  const [history, setHistory] = useState<History[]>([])
  const [busy, setBusy] = useState(false)
  const choices = catalog.filter((item) => (!audience || audience === item.audience) &&
    (!language || language === item.language) && (!channel || channel === item.channel) &&
    (!eventFilter || eventFilter === item.event) && (!status || item.active === (status === 'active')) &&
    (item.name + ' ' + item.key + ' ' + item.event).toLowerCase().includes(search.trim().toLowerCase()))
  let fields: string[] = []
  if (edit) {
    try { fields = templateVariables(edit.template.body, events[edit.template.event]?.audience ?? edit.template.audience) }
    catch { /* Show syntax errors at preview or save. */ }
  }
  function choose(template: Template, duplicate = false) {
    setEdit({ template: duplicate ? { ...template, key: '', name: template.name + ' copy', isDefault: false, active: true } : template,
      expectedVersion: duplicate ? null : template.version })
    setValues({})
    setPreview('')
    setHistory([])
    setNotice('')
  }
  function change(patch: Partial<Template>) {
    if (edit) setEdit({ ...edit, template: { ...edit.template, ...patch } })
    setPreview('')
  }
  async function save(event: FormEvent) {
    event.preventDefault()
    if (!edit || busy) return
    setBusy(true)
    setNotice('')
    try {
      const data = await fetchJson(api, { action: 'save_template', ...edit.template, expectedVersion: edit.expectedVersion })
      choose(data.template)
      onSaved()
      setNotice('Template version saved.')
    } catch (error) { setNotice((error as Error).message) }
    finally { setBusy(false) }
  }
  return <div className="space-y-3">
    <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
      <label>Search<input className={inputClass} value={search} onChange={(e) => setSearch(e.target.value)} /></label>
      <label>Audience<select className={inputClass} value={audience} onChange={(e) => setAudience(e.target.value as Audience | '')}>
        <option value="">All audiences</option><option value="customer">Customer</option><option value="vendor">Vendor</option><option value="internal">Internal</option>
      </select></label>
      <label>Language<select className={inputClass} value={language} onChange={(e) => setLanguage(e.target.value as Language | '')}>
        <option value="">All languages</option><option value="en">English</option><option value="tanglish">Tanglish</option>
      </select></label>
      <label>Channel<select className={inputClass} value={channel} onChange={(e) => setChannel(e.target.value)}>
        <option value="">All channels</option><option value="whatsapp">WhatsApp draft</option><option value="internal_note">Internal draft</option>
      </select></label>
      <label>Event<select className={inputClass} value={eventFilter} onChange={(e) => setEventFilter(e.target.value)}>
        <option value="">All events</option>{Object.entries(events).map(([key, event]) => <option key={key} value={key}>{event.name}</option>)}
      </select></label>
      <label>Status<select className={inputClass} value={status} onChange={(e) => setStatus(e.target.value)}>
        <option value="">All statuses</option><option value="active">Active</option><option value="archived">Archived</option>
      </select></label>
    </div>
    <div className="flex flex-wrap items-end gap-2">
      <label className="min-w-0 flex-1">Template<select className={inputClass} value={edit?.expectedVersion != null ? edit.template.key : ''}
        onChange={(e) => { const item = choices.find((item) => item.key === e.target.value); if (item) choose(item) }}>
        <option value="">{choices.length ? 'Select a template' : 'No matching templates'}</option>
        {choices.map((item) => <option key={item.key} value={item.key}>{item.name} · {item.audience} · {item.language} · v{item.version}</option>)}
      </select></label>
      {canEdit && <Button type="button" variant="outline" onClick={() => {
        choose({ ...seedTemplates[0], name: '', body: '', isDefault: false }, true)
        setEdit((draft) => draft && { ...draft, template: { ...draft.template, name: '' } })
      }}>New template</Button>}
    </div>
    {edit && <form onSubmit={save} className="space-y-2">
      <div className="grid gap-2 sm:grid-cols-2">
        <label>Stable key<input className={inputClass} value={edit.template.key} readOnly={!canEdit || edit.expectedVersion !== null}
          onChange={(e) => change({ key: e.target.value })} /></label>
        <label>Name<input className={inputClass} value={edit.template.name} readOnly={!canEdit}
          onChange={(e) => change({ name: e.target.value })} /></label>
        <label>Event<select className={inputClass} value={edit.template.event} disabled={!canEdit || edit.expectedVersion !== null}
          onChange={(e) => change({ event: e.target.value })}>
          {Object.entries(events).map(([key, value]) => <option key={key} value={key}>{value.name}</option>)}
        </select></label>
        <label>Language<select className={inputClass} value={edit.template.language} disabled={!canEdit || edit.expectedVersion !== null}
          onChange={(e) => change({ language: e.target.value as Language })}>
          <option value="en">English</option><option value="tanglish">Tanglish</option>
        </select></label>
      </div>
      <label className="block">Body<textarea className={inputClass} rows={4} maxLength={4096} value={edit.template.body}
        readOnly={!canEdit} onChange={(e) => change({ body: e.target.value })} /></label>
      {canEdit && <div className="flex flex-wrap gap-3">
        <label>Insert variable<select className={inputClass} value="" onChange={(e) => change({ body: edit.template.body + '{{' + e.target.value + '}}' })}>
          <option value="">Select a variable</option>
          {allowedFor(events[edit.template.event]?.audience ?? edit.template.audience).map((name) => <option key={name}>{name}</option>)}
        </select></label>
        <label><input type="checkbox" checked={edit.template.active} onChange={(e) => change({ active: e.target.checked })} /> Active</label>
        <label><input type="checkbox" checked={edit.template.isDefault} onChange={(e) => change({ isDefault: e.target.checked })} /> Default candidate</label>
      </div>}
      {fields.length > 0 && <fieldset className="grid gap-2 sm:grid-cols-2">
        <legend>Sample values for preview</legend>
        {fields.map((name) => <label key={name}>{name}<input className={inputClass} value={values[name] ?? ''} onChange={(e) => {
          setValues({ ...values, [name]: e.target.value })
          setPreview('')
        }} /></label>)}
      </fieldset>}
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" onClick={() => {
          try {
            const definition = parseTemplate({ ...edit.template, key: edit.template.key || 'sample-preview',
              name: edit.template.name || 'Sample preview', active: true })
            setPreview(renderTemplate({ ...definition, version: edit.template.version }, values))
            setNotice('')
          } catch (error) { setPreview(''); setNotice((error as Error).message) }
        }}>Preview sample</Button>
        {canEdit && <Button type="submit" disabled={busy}>Save version</Button>}
        {canEdit && edit.expectedVersion !== null &&
          <Button type="button" variant="outline" onClick={() => choose(edit.template, true)}>Duplicate</Button>}
        {edit.expectedVersion != null && edit.expectedVersion > 0 &&
          <Button type="button" variant="outline" onClick={async () => {
            try { setHistory((await fetchJson(api + '?history=' + encodeURIComponent(edit.template.key))).history) }
            catch (error) { setNotice((error as Error).message) }
          }}>Version history</Button>}
      </div>
    </form>}
    {notice && <p role="status">{notice}</p>}
    {preview && <pre className="whitespace-pre-wrap break-words rounded border p-2 font-sans">{preview}</pre>}
    {history.length > 0 && <ul className="space-y-2">{history.map((item) => <li key={item.version} className="rounded border p-2">
      <div>Version {item.version} · {new Date(item.created_at).toLocaleString()} · {item.definition.active ? 'Active' : 'Archived'}</div>
      <p className="whitespace-pre-wrap break-words">{item.definition.body}</p>
    </li>)}</ul>}
  </div>
}

function DraftEditor({ catalog, mode, conversationId, onSaved }: {
  catalog: Template[]; mode: 'inbox' | 'vendor'; conversationId?: string; onSaved: () => void
}) {
  const [key, setKey] = useState('')
  const [language, setLanguage] = useState<Language>('en')
  const [sourceId, setSourceId] = useState('')
  const [vendorName, setVendorName] = useState('')
  const [itemsSummary, setItemsSummary] = useState('')
  const [reviewed, setReviewed] = useState(false)
  const [preview, setPreview] = useState<{ body: string; requestId: string; version: number }>()
  const [editableCopy, setEditableCopy] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const supported = mode === 'vendor' ? ['vendor.rfq_created', 'vendor.enquiry']
    : ['customer.enquiry_received', 'conversation.handoff_required', ...quoteEvents]
  const options = catalog.filter((item) => item.active && supported.includes(item.event))
  const selected = options.find((item) => item.key === key)
  function reset() { setPreview(undefined); setEditableCopy(''); setNotice('') }
  async function run(save: boolean) {
    if (!selected || busy || (save && (!preview || preview.version !== selected.version))) return
    setBusy(true)
    setNotice('')
    try {
      const data = await fetchJson(api, { action: save ? 'save_draft' : 'preview_draft', key, version: selected.version,
        conversationId, sourceId: sourceId || undefined, vendorName, itemsSummary, reviewed,
        requestId: preview?.requestId, preview: preview?.body })
      if (save) { reset(); setNotice('Draft saved.'); onSaved() }
      else {
        setPreview({ body: data.body, requestId: crypto.randomUUID(), version: selected.version })
        setEditableCopy(data.body)
      }
    } catch (error) { setNotice((error as Error).message) }
    finally { setBusy(false) }
  }
  return <fieldset disabled={busy} className="space-y-2">
    <div className="grid gap-2 sm:grid-cols-2">
      <label>Use event default<select className={inputClass} value="" onChange={(e) => {
        reset()
        setSourceId('')
        try { setKey(selectTemplate(catalog, e.target.value, language).key) }
        catch (error) { setKey(''); setNotice((error as Error).message) }
      }}>
        <option value="">Choose an event</option>
        {supported.map((event) => <option key={event} value={event}>{events[event].name}</option>)}
      </select></label>
      <label>Preferred language<select className={inputClass} value={language} onChange={(e) => setLanguage(e.target.value as Language)}>
        <option value="en">English</option><option value="tanglish">Tanglish</option>
      </select></label>
    </div>
    <label className="block">Template<select className={inputClass} value={key} onChange={(e) => { setKey(e.target.value); setSourceId(''); reset() }}>
      <option value="">Select a template</option>
      {options.map((item) => <option key={item.key} value={item.key}>{item.name} · {item.language}</option>)}
    </select></label>
    {selected && quoteEvents.includes(selected.event) && <label className="block">Quote ID<input className={inputClass} value={sourceId} onChange={(e) => { setSourceId(e.target.value); reset() }} /></label>}
    {mode === 'vendor' && selected && <>
      <label className="block">Vendor name<input maxLength={150} className={inputClass} value={vendorName} onChange={(e) => { setVendorName(e.target.value); reset() }} /></label>
      <label className="block">Items, variants and quantities<textarea maxLength={3000} className={inputClass} value={itemsSummary} onChange={(e) => { setItemsSummary(e.target.value); reset() }} /></label>
      <label className="block"><input type="checkbox" checked={reviewed} onChange={(e) => { setReviewed(e.target.checked); reset() }} /> I checked these details against the procurement request.</label>
    </>}
    {preview && <>
      <p className="whitespace-pre-wrap break-words rounded border p-2">{preview.body}</p>
      <details><summary>Editable working copy</summary>
        <label className="block">Edits are local. Save keeps the verified template snapshot.
          <textarea className={inputClass} rows={4} value={editableCopy} onChange={(e) => setEditableCopy(e.target.value)} />
        </label>
      </details>
    </>}
    <div className="flex flex-wrap gap-2">
      <Button type="button" variant="outline" disabled={!selected} onClick={() => void run(false)}>Preview draft</Button>
      <Button type="button" disabled={!preview || !selected || preview.version !== selected.version} onClick={() => void run(true)}>Save reviewed draft</Button>
    </div>
    {notice && <p role="status">{notice}</p>}
  </fieldset>
}

function allowedFor(audience: Audience) {
  return variables.filter((name) => {
    try { templateVariables('{{' + name + '}}', audience); return true }
    catch { return false }
  })
}
