'use client';

import { useEffect, useState, type FormEvent } from 'react';
import {
  RULE_ACTIONS,
  RULE_FIELDS,
  RULE_OPERATORS,
  RuleAction,
  RuleCondition,
  RuleField,
  RuleOperator,
  RuleOverview,
  canManageRules,
  canTestRules,
  describeCondition,
  parseConditionValue,
  parseSample,
} from './rule-management-contract';

const control =
  'rounded-lg border border-white/15 bg-slate-900 px-3 py-2 text-sm text-slate-100';
const card = 'rounded-lg border border-white/10 bg-[#101b2e] p-4';

interface DraftCondition {
  field: RuleField;
  operator: RuleOperator;
  value: string;
}

const emptyCondition = (): DraftCondition => ({
  field: 'amount',
  operator: 'gte',
  value: '10000',
});

function conditionPayload(conditions: DraftCondition[]): RuleCondition[] {
  return conditions.map((condition) => ({
    field: condition.field,
    operator: condition.operator,
    value: parseConditionValue(condition.field, condition.operator, condition.value),
  }));
}

export default function RuleManagement({ role }: { role: string }) {
  const manageable = canManageRules(role);
  const testable = canTestRules(role);
  const platform = role === 'SUPER_ADMIN';

  const [orgId, setOrgId] = useState('');
  const [organisations, setOrganisations] = useState<{ id: string; name: string }[]>([]);
  const [enabledFilter, setEnabledFilter] = useState('');
  const [data, setData] = useState<RuleOverview>();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(true);
  const [refresh, setRefresh] = useState(0);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [priority, setPriority] = useState('100');
  const [action, setAction] = useState<RuleAction>('REVIEW');
  const [match, setMatch] = useState<'ALL' | 'ANY'>('ALL');
  const [formEnabled, setFormEnabled] = useState(true);
  const [conditions, setConditions] = useState<DraftCondition[]>([emptyCondition()]);

  const [sample, setSample] = useState('{"amount":"25000","currency":"NGN","paymentChannel":"Mobile Money","riskLevel":"MEDIUM"}');
  const [testAction, setTestAction] = useState<RuleAction>('REVIEW');
  const [testResult, setTestResult] = useState<Record<string, unknown> | null>(null);
  const [testing, setTesting] = useState(false);

  useEffect(() => {
    if (!platform) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch('/api/tenants', { cache: 'no-store', signal: controller.signal });
        if (!response.ok) return;
        const result: unknown = await response.json();
        if (result && typeof result === 'object' && Array.isArray((result as { tenants?: unknown }).tenants)) {
          setOrganisations(
            ((result as { tenants: unknown[] }).tenants as { id: string; name: string }[])
              .map((tenant) => ({ id: tenant.id, name: tenant.name })),
          );
        }
      } catch {
        // The rule inventory still loads; the optional tenant filter stays empty.
      }
    })();
    return () => controller.abort();
  }, [platform]);

  useEffect(() => {
    const controller = new AbortController();
    const query = new URLSearchParams();
    if (orgId) query.set('orgId', orgId);
    if (enabledFilter) query.set('enabled', enabledFilter);

    void (async () => {
      setLoading(true);
      try {
        const response = await fetch(`/api/rules?${query}`, {
          cache: 'no-store',
          signal: controller.signal,
        });
        if (response.status === 401) {
          window.location.replace('/api/auth/session-expired');
          return;
        }
        if (!response.ok) throw new Error('Rule inventory unavailable.');
        setData(await response.json());
        setError('');
      } catch (reason) {
        if (!controller.signal.aborted) {
          setError(reason instanceof Error ? reason.message : 'Refresh failed.');
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    })();
    return () => controller.abort();
  }, [orgId, enabledFilter, refresh]);

  function resetForm() {
    setEditingId(null);
    setName('');
    setDescription('');
    setPriority('100');
    setAction('REVIEW');
    setMatch('ALL');
    setFormEnabled(true);
    setConditions([emptyCondition()]);
  }

  async function submitRule(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!manageable) return;
    setError('');
    setNotice('');
    const payload = {
      name,
      description,
      priority: Number(priority),
      action,
      enabled: formEnabled,
      match,
      conditions: conditionPayload(conditions),
      ...(platform && orgId ? { orgId } : {}),
      ...(editingId ? {} : {}),
    };
    try {
      const response = await fetch(editingId ? `/api/rules/${encodeURIComponent(editingId)}` : '/api/rules', {
        method: editingId ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!response.ok) {
        const result: unknown = await response.json().catch(() => null);
        const message = result && typeof result === 'object' && 'message' in result
          ? String((result as { message: unknown }).message)
          : 'Rule could not be saved.';
        throw new Error(Array.isArray(message) ? message.join(', ') : message);
      }
      setNotice(editingId ? 'Rule updated.' : 'Rule created.');
      resetForm();
      setRefresh((value) => value + 1);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Rule could not be saved.');
    }
  }

  async function toggleRule(ruleId: string, enabled: boolean) {
    setError('');
    setNotice('');
    try {
      const response = await fetch(`/api/rules/${encodeURIComponent(ruleId)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: !enabled }),
      });
      if (!response.ok) throw new Error('Rule status could not be changed.');
      setNotice(enabled ? 'Rule disabled.' : 'Rule enabled.');
      setRefresh((value) => value + 1);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Rule status could not be changed.');
    }
  }

  function editRule(rule: RuleOverview['rules'][number]) {
    setEditingId(rule.id);
    setName(rule.name);
    setDescription(rule.description ?? '');
    setPriority(String(rule.priority));
    setAction(rule.action);
    setMatch(rule.match);
    setFormEnabled(rule.enabled);
    setConditions(rule.conditions.length
      ? rule.conditions.map((condition) => ({
          field: condition.field,
          operator: condition.operator,
          value: Array.isArray(condition.value) ? condition.value.join(', ') : String(condition.value),
        }))
      : [emptyCondition()]);
  }

  async function runTest(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!testable) return;
    setTesting(true);
    setError('');
    setTestResult(null);
    const parsed = parseSample(sample);
    if (!parsed.sample) {
      setError(parsed.error ?? 'Invalid sample.');
      setTesting(false);
      return;
    }
    try {
      const response = await fetch('/api/rules/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          match,
          conditions: conditionPayload(conditions),
          action: testAction,
          sample: parsed.sample,
          ...(platform && orgId ? { orgId } : {}),
        }),
      });
      const result: unknown = await response.json();
      if (!response.ok) {
        const message = result && typeof result === 'object' && 'message' in result
          ? String((result as { message: unknown }).message)
          : 'Rule test failed.';
        throw new Error(message);
      }
      setTestResult(result as Record<string, unknown>);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Rule test failed.');
    } finally {
      setTesting(false);
    }
  }

  return (
    <section aria-labelledby="rules-heading" className="space-y-5 rounded-xl border border-white/10 bg-[#0c1424] p-6 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="rules-heading" className="text-xl font-semibold text-slate-100">Detection rules</h2>
          <p className="mt-1 text-sm text-slate-400">
            Tenant-scoped rules can only preserve or escalate a model decision; they never downgrade to ALLOW.
            {data ? data.scope.platformAggregate ? ' Platform aggregate.' : ` Tenant: ${data.scope.orgId}.` : ''}
          </p>
        </div>
        <button type="button" className={control} onClick={() => setRefresh((value) => value + 1)}>
          Refresh rules
        </button>
      </div>

      <div className="flex flex-wrap gap-3">
        {platform && (
          <label>
            Organisation
            <select aria-label="Rule organisation" className={`${control} ml-2`} value={orgId} onChange={(event) => setOrgId(event.target.value)}>
              <option value="">All organisations</option>
              {organisations.map((tenant) => <option key={tenant.id} value={tenant.id}>{tenant.name}</option>)}
            </select>
          </label>
        )}
        <label>
          Status
          <select aria-label="Rule status filter" className={`${control} ml-2`} value={enabledFilter} onChange={(event) => setEnabledFilter(event.target.value)}>
            <option value="">All rules</option>
            <option value="true">Enabled</option>
            <option value="false">Disabled</option>
          </select>
        </label>
      </div>

      {loading && <p role="status" className="text-sm text-slate-400">Loading rules…</p>}
      {error && <p role="alert" className="rounded-lg bg-red-500/10 p-3 text-sm text-red-300">{error}</p>}
      {notice && <p role="status" className="rounded-lg bg-emerald-500/10 p-3 text-sm text-emerald-300">{notice}</p>}

      <div className="overflow-x-auto rounded-lg border border-white/10 bg-[#101b2e]">
        <table className="w-full min-w-[760px] text-left text-sm">
          <thead className="border-b border-white/10 text-slate-400">
            <tr><th className="p-3">Rule</th><th className="p-3">Conditions</th><th className="p-3">Action</th><th className="p-3">Priority</th><th className="p-3">Version</th><th className="p-3">Status</th>{manageable && <th className="p-3">Actions</th>}</tr>
          </thead>
          <tbody>
            {(data?.rules ?? []).map((rule) => (
              <tr key={rule.id} className="border-b border-white/5 last:border-0">
                <td className="p-3"><strong className="block text-slate-100">{rule.name}</strong><small className="text-slate-400">{rule.orgId}</small></td>
                <td className="p-3 text-slate-300">{rule.conditions.map(describeCondition).join(` ${rule.match} `) || 'No conditions'}</td>
                <td className="p-3"><span className={rule.action === 'BLOCK' ? 'text-red-300' : 'text-amber-300'}>{rule.action}</span></td>
                <td className="p-3">{rule.priority}</td>
                <td className="p-3">{rule.version}</td>
                <td className="p-3">{rule.enabled ? 'Enabled' : 'Disabled'}</td>
                {manageable && (
                  <td className="p-3">
                    <div className="flex flex-wrap gap-2">
                      <button type="button" className={control} onClick={() => editRule(rule)}>Edit</button>
                      <button type="button" className={control} onClick={() => void toggleRule(rule.id, rule.enabled)}>
                        {rule.enabled ? 'Disable' : 'Enable'}
                      </button>
                    </div>
                  </td>
                )}
              </tr>
            ))}
            {data && data.rules.length === 0 && <tr><td className="p-4 text-slate-400" colSpan={manageable ? 7 : 6}>No rules are visible for this scope.</td></tr>}
          </tbody>
        </table>
      </div>

      {manageable && (
        <form onSubmit={(event) => void submitRule(event)} className={`${card} space-y-3`} aria-label="Rule editor">
          <h3 className="text-lg font-semibold text-slate-100">{editingId ? 'Edit rule' : 'Create rule'}</h3>
          <div className="flex flex-wrap gap-3">
            <label className="min-w-56 flex-1">Name<input aria-label="Rule name" className={`${control} mt-1 w-full`} value={name} onChange={(event) => setName(event.target.value)} required minLength={3} maxLength={80} /></label>
            <label>Priority<input aria-label="Rule priority" className={`${control} ml-2`} type="number" min={0} max={10000} value={priority} onChange={(event) => setPriority(event.target.value)} /></label>
            <label>Action<select aria-label="Rule action" className={`${control} ml-2`} value={action} onChange={(event) => setAction(event.target.value as RuleAction)}>{RULE_ACTIONS.map((item) => <option key={item}>{item}</option>)}</select></label>
            <label>Match<select aria-label="Rule match" className={`${control} ml-2`} value={match} onChange={(event) => setMatch(event.target.value as 'ALL' | 'ANY')}><option>ALL</option><option>ANY</option></select></label>
            <label className="flex items-center gap-2">Enabled<input aria-label="Rule enabled" type="checkbox" checked={formEnabled} onChange={(event) => setFormEnabled(event.target.checked)} /></label>
          </div>
          <label className="block">Description<input aria-label="Rule description" className={`${control} mt-1 w-full`} value={description} onChange={(event) => setDescription(event.target.value)} maxLength={500} /></label>
          <div className="space-y-2">
            {conditions.map((condition, index) => (
              <div key={index} className="flex flex-wrap items-end gap-2">
                <label>Field<select aria-label={`Condition ${index + 1} field`} className={`${control} ml-2`} value={condition.field} onChange={(event) => setConditions((current) => current.map((item, position) => position === index ? { ...item, field: event.target.value as RuleField } : item))}>{RULE_FIELDS.map((field) => <option key={field}>{field}</option>)}</select></label>
                <label>Operator<select aria-label={`Condition ${index + 1} operator`} className={`${control} ml-2`} value={condition.operator} onChange={(event) => setConditions((current) => current.map((item, position) => position === index ? { ...item, operator: event.target.value as RuleOperator } : item))}>{RULE_OPERATORS.map((operator) => <option key={operator}>{operator}</option>)}</select></label>
                <label className="flex-1">Value<input aria-label={`Condition ${index + 1} value`} className={`${control} mt-1 w-full`} value={condition.value} onChange={(event) => setConditions((current) => current.map((item, position) => position === index ? { ...item, value: event.target.value } : item))} required /></label>
                {conditions.length > 1 && <button type="button" className={control} onClick={() => setConditions((current) => current.filter((_, position) => position !== index))}>Remove</button>}
              </div>
            ))}
            <button type="button" className={control} disabled={conditions.length >= 20} onClick={() => setConditions((current) => [...current, emptyCondition()])}>Add condition</button>
          </div>
          <div className="flex gap-2">
            <button type="submit" className={control}>{editingId ? 'Save changes' : 'Create rule'}</button>
            {editingId && <button type="button" className={control} onClick={resetForm}>Cancel edit</button>}
          </div>
        </form>
      )}

      {testable && (
        <form onSubmit={(event) => void runTest(event)} className={`${card} space-y-3`} aria-label="Rule test mode">
          <h3 className="text-lg font-semibold text-slate-100">Dry-run test mode</h3>
          <p className="text-sm text-slate-400">Uses the editor conditions above and writes no rule, transaction or decision.</p>
          <label className="block">Simulated action<select aria-label="Test action" className={`${control} ml-2`} value={testAction} onChange={(event) => setTestAction(event.target.value as RuleAction)}>{RULE_ACTIONS.map((item) => <option key={item}>{item}</option>)}</select></label>
          <label className="block">Sample JSON<textarea aria-label="Test sample" className={`${control} mt-1 min-h-24 w-full font-mono`} value={sample} onChange={(event) => setSample(event.target.value)} /></label>
          <button type="submit" className={control} disabled={testing}>{testing ? 'Testing…' : 'Run dry run'}</button>
          {testResult && (
            <div className="rounded-lg border border-white/10 bg-slate-950/60 p-3 text-sm">
              <p><strong>Matched:</strong> {String(testResult.matched)} · <strong>Simulated action:</strong> {String(testResult.simulatedAction ?? '—')}</p>
              <p className="mt-1 text-slate-400">{String(testResult.audit ?? '')}</p>
              <pre className="mt-2 overflow-x-auto whitespace-pre-wrap text-xs text-slate-300">{JSON.stringify(testResult.observed ?? {}, null, 2)}</pre>
            </div>
          )}
        </form>
      )}
    </section>
  );
}
