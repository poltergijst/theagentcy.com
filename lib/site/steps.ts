import { askForJson } from '@/lib/agents/ask';
import { SITE_PROMPTS } from '@/lib/site/prompts';
import { checkSite } from '@/lib/site/checks';
import { deployPreview } from '@/lib/site/deploy';
import { takeOffline } from '@/lib/site/offline';
import { languageProblem, thinSections } from '@/lib/site/plan-rules';
import { checkChange, readFiles, type SiteFile } from '@/lib/site/rules';
import { STARTER_FILES, renderSite } from '@/lib/site/template';
import { getSupabase } from '@/lib/supabase';

type Json = Record<string, unknown>;
/** One change from a client, and whether it fits the job sheet. */
export type ChangeItem = { text: string; fits: boolean; reason: string };

export type SiteStep = 'plan' | 'copy' | 'build' | 'check';
export type StepResult = {
  passed: boolean;
  feedback: string;
  output: Json;
  /** The site itself is wrong, so the developer has to change it before the next check. */
  rebuild?: boolean;
};

/** The fixed steps for a landing page. Each one needs the result of the one before. */
export const SITE_STEPS: { step: SiteStep; agent: string; title: string }[] = [
  { step: 'plan', agent: 'architect', title: 'Plan the page' },
  { step: 'copy', agent: 'copywriter', title: 'Write the text' },
  { step: 'build', agent: 'dev', title: 'Build the site' },
  { step: 'check', agent: 'qa', title: 'Check the site' },
];

export function isSiteStep(value: unknown): value is SiteStep {
  return SITE_STEPS.some((s) => s.step === value);
}

/** The files the agents have written so far. */
export async function loadSiteFiles(projectId: string): Promise<SiteFile[]> {
  const { data, error } = await getSupabase()
    .from('project_files')
    .select('path, content')
    .eq('project_id', projectId)
    .order('path', { ascending: true });
  if (error) throw error;
  return data;
}

const section = (name: string, value: unknown) =>
  `\n\n${name}:\n${typeof value === 'string' ? value : JSON.stringify(value)}`;

/** Writing a whole page takes the longest. With the check after it, this stays within the worker's 5 minutes. */
const BUILD_TIMES = { patience: 130_000, backup: 45_000 };

const texts = (value: unknown) =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string' && !!v.trim()) : [];

const THIN = 'These sections have fewer than two different facts from the scope';

export async function runSiteStep(
  projectId: string,
  step: SiteStep,
  scope: Json,
  previousFeedback: unknown
): Promise<StepResult> {
  if (step === 'check') return checkBuiltSite(projectId, scope);

  const { data: done, error } = await getSupabase()
    .from('agency_tasks')
    .select('input_artifact, output_artifact')
    .eq('project_id', projectId)
    .eq('status', 'completed');
  if (error) throw error;
  const result = (name: SiteStep): Json =>
    done.find((t) => t.input_artifact?.step === name)?.output_artifact?.result ?? {};

  const feedback = previousFeedback ? section('FIX THIS FROM YOUR LAST ATTEMPT', previousFeedback) : '';
  const scopeText = section('SCOPE', scope);

  if (step === 'plan') {
    const plan = await askForJson(SITE_PROMPTS.plan + scopeText + feedback);
    const count = Array.isArray(plan.sections) ? plan.sections.length : 0;
    // Asked once. A client with few facts gets a short page, and a paid job never stops over it.
    const thin = String(previousFeedback).includes(THIN) ? [] : thinSections(plan.sections, scope);
    const passed = count >= 1 && count <= 7 && !thin.length;
    return {
      passed,
      feedback: passed
        ? 'The plan is complete.'
        : thin.length
          ? `${THIN}, so they would look empty. Combine them with another section, and don't invent or repeat anything: ${thin.join(', ')}.`
          : `The plan has ${count} sections. Use 1 to 7.`,
      output: { result: plan },
    };
  }

  const planText = section('PLAN', result('plan'));

  if (step === 'copy') {
    const copy = await askForJson(SITE_PROMPTS.copy + scopeText + planText + feedback);
    if (!Array.isArray(copy.sections) || !copy.sections.length) {
      return { passed: false, feedback: 'The copy has no sections.', output: { result: copy } };
    }
    const verdict = await askForJson(SITE_PROMPTS.checkCopy + scopeText + planText + section('COPY', copy));
    const invented = texts(verdict.invented_facts);
    return {
      passed: verdict.passed === true && !invented.length,
      feedback: [verdict.feedback, ...invented.map((f) => `Remove this invented fact: ${f}`)].filter(Boolean).join('\n'),
      output: { result: copy },
    };
  }

  const changes = await loadChanges(projectId);
  const copyText = section('APPROVED COPY', result('copy')) + (changes.length ? section('CLIENT CHANGES', changes) : '');
  const current = await loadSiteFiles(projectId);
  const answer = await askForJson(
    SITE_PROMPTS.build + scopeText + planText + copyText +
      section('CURRENT FILES', current.length ? current : STARTER_FILES) +
      feedback,
    BUILD_TIMES
  );
  const changed = readFiles(answer.files);
  const problems = checkChange(changed, current);
  if (problems.length) {
    // Refused as a whole. Nothing is saved.
    return { passed: false, feedback: problems.join('\n'), output: { refused: problems } };
  }

  const { error: saveError } = await getSupabase()
    .from('project_files')
    .upsert(
      changed.map((f) => ({ project_id: projectId, ...f, updated_at: new Date().toISOString() })),
      { onConflict: 'project_id,path' }
    );
  if (saveError) throw saveError;

  const files = await loadSiteFiles(projectId);
  const agreed = texts(scope.deliverables);
  const verdict = await askForJson(
    SITE_PROMPTS.checkBuild + scopeText + copyText +
      section('DELIVERABLES', agreed.map((name, i) => `${i + 1}. ${name}`).join('\n')) +
      section('FILES', files)
  );

  // Judge each agreed deliverable here, so that a cheerful "passed" can't hide a missing one.
  const checked = Array.isArray(verdict.deliverables) ? (verdict.deliverables as Json[]) : [];
  const deliverables = agreed.map((name, i) => ({
    name,
    present: checked.some((d) => d?.number === i + 1 && d.present === true),
  }));
  const missing = deliverables.filter((d) => !d.present);
  const invented = texts(verdict.invented_facts);
  // After a change round the client may have asked for another language.
  const language = languageProblem({
    agreed: changes.length ? '' : scope.language,
    marked: JSON.parse(files.find((f) => f.path === 'site.json')?.content ?? '{}').lang,
    found: verdict.language,
  });
  return {
    passed: verdict.passed === true && !missing.length && !invented.length && !language,
    feedback: [
      verdict.feedback,
      language,
      ...missing.map((d) => `Missing deliverable: ${d.name}`),
      ...invented.map((f) => `Remove this invented fact: ${f}`),
    ].filter(Boolean).join('\n'),
    output: { result: { files: files.map((f) => f.path), deliverables } },
  };
}

async function checkBuiltSite(projectId: string, scope: Json): Promise<StepResult> {
  const version = await nextVersion(projectId);
  const source = await loadSiteFiles(projectId);
  const site = renderSite(source, { preview: true });
  const url = await deployPreview(projectId, site);
  // A job that ended meanwhile has lost its page, and this step just put it back.
  if (await takeOffline(projectId)) throw new Error('The job ended during the check.');

  const clientText = JSON.stringify([scope.facts, scope.deliverables, await loadChanges(projectId)]);
  const { problems, clientLinks, ...scores } = await checkSite(url, clientText);
  const result = { url, ...scores, problems, clientLinks };
  if (problems.length) {
    return { passed: false, rebuild: true, feedback: problems.join('\n'), output: { result } };
  }

  await keepVersion(projectId, version, url, { source, site });
  if (clientLinks.length) {
    const { error } = await getSupabase().from('messages').insert({
      project_id: projectId,
      sender_role: 'pm_agent',
      content: `We can't open ${clientLinks.length === 1 ? 'this link' : 'these links'} from you yet: ${clientLinks.join(', ')}. Check the address. If it has to change, put the right one in your list of changes.`,
    });
    if (error) console.error('Unable to post an update.', error);
  }
  return { passed: true, feedback: 'The site passes every check.', output: { result } };
}

/** Read before the work on a version starts, because accepting an earlier one meanwhile sets the count back. */
async function nextVersion(projectId: string): Promise<number> {
  const { data, error } = await getSupabase().from('projects').select('change_rounds').eq('id', projectId).single();
  if (error) throw error;
  return data.change_rounds + 1;
}

/** Saves this version and shows it in the portal. Only for a site that passed, or that the owner approved. */
async function keepVersion(projectId: string, version: number, url: string, files: { source: SiteFile[]; site: SiteFile[] }) {
  const supabase = getSupabase();
  // Kept as it is, so that it stays clear which version the client accepted. First, because every preview needs its copy.
  const { error: versionError } = await supabase
    .from('site_versions')
    .upsert(
      { project_id: projectId, version, files, preview_url: url },
      { onConflict: 'project_id,version' }
    );
  if (versionError) throw versionError;

  const { error: urlError } = await supabase
    .from('projects')
    .update({ preview_url: url, updated_at: new Date().toISOString() })
    .eq('id', projectId)
    // The client may just have accepted the version before this one.
    .in('status', ['in_progress', 'qa_review']);
  if (urlError) throw urlError;
}

/** Keeps the built site that didn't pass every check, because the owner looked at it and approved it. */
export async function approveSite(projectId: string, version: number, url: string) {
  const source = await loadSiteFiles(projectId);
  await keepVersion(projectId, version, url, { source, site: renderSite(source, { preview: true }) });
}

/** The changes the client asked for, round by round. */
async function loadChanges(projectId: string) {
  const { data, error } = await getSupabase()
    .from('change_requests')
    .select('round, items')
    .eq('project_id', projectId)
    .not('round', 'is', null)
    .order('round', { ascending: true });
  if (error) throw error;
  return data.map((r) => ({
    round: r.round,
    changes: (r.items as ChangeItem[]).filter((i) => i.fits).map((i) => i.text),
  }));
}

/** Puts the last two steps back in the queue for a change round. Safe to repeat. */
export async function queueRebuild(projectId: string) {
  const supabase = getSupabase();
  const { data, error } = await supabase
    .from('agency_tasks')
    .select('id, input_artifact')
    .eq('project_id', projectId)
    .eq('status', 'completed');
  if (error) throw error;
  for (const task of data) {
    const step = task.input_artifact?.step;
    if (step !== 'build' && step !== 'check') continue;
    const { error: queueError } = await supabase
      .from('agency_tasks')
      .update({ status: 'pending', retry_count: 0, started_at: null, output_artifact: null, input_artifact: { step } })
      .eq('id', task.id)
      .eq('status', 'completed');
    if (queueError) throw queueError;
  }
}

/** Sends the site back to the developer. The check stays open and runs again after the build. */
export async function reopenBuild(projectId: string, feedback: string) {
  const supabase = getSupabase();
  const { data, error } = await supabase
    .from('agency_tasks')
    .select('id, input_artifact')
    .eq('project_id', projectId)
    .eq('status', 'completed');
  if (error) throw error;
  const build = data.find((t) => t.input_artifact?.step === 'build');
  if (!build) throw new Error('There is no finished build to send back.');

  const { error: reopenError } = await supabase
    .from('agency_tasks')
    .update({
      status: 'pending',
      retry_count: 0,
      input_artifact: { step: 'build', previous_qa_feedback: feedback },
    })
    .eq('id', build.id);
  if (reopenError) throw reopenError;
}
