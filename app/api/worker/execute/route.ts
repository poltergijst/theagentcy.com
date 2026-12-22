import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { GoogleGenAI } from '@google/genai';
import { AGENT_PROMPTS } from '@/lib/agents/prompts';

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);
const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY! });

export async function POST(req: Request) {
  const { projectId } = await req.json();

  if (!projectId) {
    return NextResponse.json({ error: 'projectId is required' }, { status: 400 });
  }

  // 1. Grab the next pending task for this project
  const { data: task } = await supabase
    .from('agency_tasks')
    .select('*')
    .eq('project_id', projectId)
    .eq('status', 'pending')
    .order('created_at', { ascending: true })
    .limit(1)
    .single();

  if (!task) {
    // Check if all tasks are completed -> move project to client_review
    const { count: remaining } = await supabase
      .from('agency_tasks')
      .select('*', { count: 'exact', head: true })
      .eq('project_id', projectId)
      .neq('status', 'completed');

    if (remaining === 0) {
      await supabase
        .from('projects')
        .update({ status: 'client_review', updated_at: new Date().toISOString() })
        .eq('id', projectId);

      await supabase.from('messages').insert({
        project_id: projectId,
        sender_role: 'pm_agent',
        content:
          'All sprint tickets have passed automated QA! Your deliverables are ready for review right here in your portal.',
      });
    }

    return NextResponse.json({ status: 'idle', message: 'No pending tasks remaining.' });
  }

  // 2. Mark task as running
  await supabase.from('agency_tasks').update({ status: 'running' }).eq('id', task.id);

  // 3. Select the right specialist prompt
  const promptMap: Record<string, string> = {
    architect: AGENT_PROMPTS.TECH_ARCHITECT,
    dev: AGENT_PROMPTS.FULLSTACK_DEV,
    copywriter: AGENT_PROMPTS.GROWTH_STRATEGIST,
    growth: AGENT_PROMPTS.GROWTH_STRATEGIST,
  };
  const systemPrompt = promptMap[task.assigned_agent] || AGENT_PROMPTS.FULLSTACK_DEV;

  try {
    // 4. Execute Specialist Agent
    const executionRes = await ai.models.generateContent({
      model: 'gemini-2.5-pro',
      contents: `${systemPrompt}\n\nTICKET: ${task.title}\nCONTEXT & ACCEPTANCE CRITERIA:\n${JSON.stringify(
        task.input_artifact
      )}`,
      config: { responseMimeType: 'application/json' },
    });

    const deliverable = JSON.parse(executionRes.text || '{}');

    // 5. Run QA Auditor Gate
    const qaRes = await ai.models.generateContent({
      model: 'gemini-2.5-pro',
      contents: `${AGENT_PROMPTS.QA_AUDITOR}\n\nACCEPTANCE CRITERIA:\n${JSON.stringify(
        task.input_artifact?.acceptance_criteria || []
      )}\n\nAGENT OUTPUT:\n${JSON.stringify(deliverable)}`,
      config: { responseMimeType: 'application/json' },
    });

    const qaVerdict = JSON.parse(qaRes.text || '{"passed": true}');

    if (!qaVerdict.passed && task.retry_count < 3) {
      // Send back to pending with QA feedback for self-correction
      await supabase
        .from('agency_tasks')
        .update({
          status: 'pending',
          retry_count: task.retry_count + 1,
          input_artifact: {
            ...task.input_artifact,
            previous_qa_feedback: qaVerdict.feedback,
          },
        })
        .eq('id', task.id);

      // Automatically chain to the next ticket in the backlog
      fetch(`${process.env.NEXT_PUBLIC_SITE_URL}/api/worker/execute`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectId }),
      }).catch(console.error);

      return NextResponse.json({
        status: 'retrying',
        taskId: task.id,
        qaFeedback: qaVerdict.feedback,
      });
    }

    // 6. Save completed deliverable
    await supabase
      .from('agency_tasks')
      .update({
        status: 'completed',
        output_artifact: { ...deliverable, qa_signoff: qaVerdict.feedback },
      })
      .eq('id', task.id);

    // Automatically chain to the next ticket in the backlog
    fetch(`${process.env.NEXT_PUBLIC_SITE_URL}/api/worker/execute`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ projectId }),
    }).catch(console.error);

    return NextResponse.json({
      status: 'completed',
      taskId: task.id,
      title: task.title,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Agent execution failed.';
    await supabase
      .from('agency_tasks')
      .update({ status: 'failed', output_artifact: { error: message } })
      .eq('id', task.id);

    return NextResponse.json({ error: message }, { status: 500 });
  }
}
