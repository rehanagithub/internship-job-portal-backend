import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { supabaseAdmin } from '../lib/supabase.js';
import { createNotification } from '../lib/notifications.js';

const router = Router();
router.use(requireAuth);

async function getCandidateId(userId) {
  const { data } = await supabaseAdmin.from('candidate_profiles').select('id').eq('user_id', userId).single();
  return data?.id || null;
}
async function getEmployerId(userId) {
  const { data } = await supabaseAdmin.from('employer_profiles').select('id').eq('user_id', userId).single();
  return data?.id || null;
}

// POST /api/applications
router.post('/', async (req, res) => {
  try {
    if (req.user.role !== 'candidate') return res.status(403).json({ error: 'Only candidates can apply' });
    const cid = await getCandidateId(req.user.id);
    if (!cid) return res.status(404).json({ error: 'Candidate profile not found' });
    const { job_id, cover_letter, resume_id, answers } = req.body;
    if (!job_id) return res.status(400).json({ error: 'job_id required' });

    const { data: existing } = await supabaseAdmin.from('applications').select('id').eq('job_id', job_id).eq('candidate_id', cid).single();
    if (existing) return res.status(400).json({ error: 'Already applied to this job' });

    let resume_url = null;
    if (resume_id) {
      const { data: r } = await supabaseAdmin.from('resumes').select('file_url').eq('id', resume_id).eq('candidate_id', cid).single();
      resume_url = r?.file_url || null;
    }

    // AI score calculation
    const [profileData, skillsData, jobData] = await Promise.all([
      supabaseAdmin.from('candidate_profiles').select('profile_completion').eq('id', cid).single(),
      supabaseAdmin.from('skills').select('name').eq('candidate_id', cid),
      supabaseAdmin.from('jobs').select('skills_required').eq('id', job_id).single(),
    ]);
    let aiScore = (profileData.data?.profile_completion || 10) / 2;
    if (skillsData.data && jobData.data?.skills_required) {
      const cs = skillsData.data.map(s => s.name.toLowerCase());
      const js = jobData.data.skills_required.map(s => s.toLowerCase());
      const matched = js.filter(s => cs.some(c => c.includes(s) || s.includes(c)));
      if (js.length > 0) aiScore = Math.min(100, aiScore + (matched.length / js.length) * 50);
    }

    const { data: app, error } = await supabaseAdmin.from('applications')
      .insert({ job_id, candidate_id: cid, cover_letter, resume_url, ai_score: Math.round(aiScore), status: 'applied' })
      .select('*, job:jobs(*, employer:employer_profiles(*))').single();
    if (error) throw error;

    if (answers?.length) {
      await supabaseAdmin.from('application_answers').insert(answers.map(a => ({ application_id: app.id, question_id: a.question_id, answer: a.answer })));
    }

    // Increment count
    const { data: j } = await supabaseAdmin.from('jobs').select('applications_count').eq('id', job_id).single();
    await supabaseAdmin.from('jobs').update({ applications_count: (j?.applications_count || 0) + 1 }).eq('id', job_id);

    // Notify employer
    const { data: empJob } = await supabaseAdmin.from('jobs').select('title, employer:employer_profiles(user_id)').eq('id', job_id).single();
    if (empJob?.employer) {
      const emp = Array.isArray(empJob.employer) ? empJob.employer[0] : empJob.employer;
      await createNotification({ userId: emp.user_id, type: 'new_application', title: 'New Application', message: `Someone applied to "${empJob.title}"` });
    }
    await createNotification({ userId: req.user.id, type: 'application_submitted', title: 'Application Submitted', message: 'Your application was submitted successfully' });

    res.status(201).json(app);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to apply' });
  }
});

// GET /api/applications (candidate)
router.get('/', async (req, res) => {
  try {
    if (req.user.role !== 'candidate') return res.status(403).json({ error: 'Use /employer for employer applications' });
    const cid = await getCandidateId(req.user.id);
    if (!cid) return res.json({ applications: [], total: 0, page: 1, limit: 20, total_pages: 0 });
    const { status, page = '1', limit = '20' } = req.query;
    const pageNum = Math.max(1, parseInt(page));
    const limitNum = Math.min(100, parseInt(limit));
    const offset = (pageNum - 1) * limitNum;
    let query = supabaseAdmin.from('applications').select('*, job:jobs(*, employer:employer_profiles(*))', { count: 'exact' }).eq('candidate_id', cid).order('applied_at', { ascending: false });
    if (status) query = query.eq('status', status);
    query = query.range(offset, offset + limitNum - 1);
    const { data, error, count } = await query;
    if (error) throw error;
    res.json({ applications: data || [], total: count || 0, page: pageNum, limit: limitNum, total_pages: Math.ceil((count || 0) / limitNum) });
  } catch (err) {
    console.error('Failed to list applications:', err);
    res.status(500).json({ error: 'Failed to list applications' });
  }
});

// GET /api/applications/employer
router.get('/employer', async (req, res) => {
  try {
    if (req.user.role !== 'employer') return res.status(403).json({ error: 'Employer only' });

    const eid = await getEmployerId(req.user.id);
    console.log('DEBUG /applications/employer — req.user.id:', req.user.id, '→ employer_profiles.id:', eid);
    if (!eid) return res.json({ applications: [], total: 0, page: 1, limit: 20, total_pages: 0 });

    const { job_id, status, search, sort_by = 'applied_at', page = '1', limit = '20' } = req.query;
    const pageNum = Math.max(1, parseInt(page));
    const limitNum = Math.min(100, parseInt(limit));
    const offset = (pageNum - 1) * limitNum;

    const { data: myJobs, error: jobsError } = await supabaseAdmin.from('jobs').select('id, title, employer_id').eq('employer_id', eid);
    console.log('DEBUG myJobs:', myJobs, 'jobsError:', jobsError);

    const jobIds = (myJobs || []).map(j => j.id);
    console.log('DEBUG jobIds:', jobIds);

    if (!jobIds.length) {
      console.log('DEBUG — no jobs found for this employer_id, returning empty result early');
      return res.json({ applications: [], total: 0, page: 1, limit: 20, total_pages: 0 });
    }

    let query = supabaseAdmin.from('applications').select('*, candidate:candidate_profiles(*), job:jobs(*)', { count: 'exact' }).in('job_id', jobIds);
    if (job_id) query = query.eq('job_id', job_id);
    if (status) query = query.eq('status', status);
    const validSort = ['applied_at', 'ai_score', 'updated_at'];
    query = query.order(validSort.includes(sort_by) ? sort_by : 'applied_at', { ascending: false }).range(offset, offset + limitNum - 1);

    const { data, error, count } = await query;
    console.log('DEBUG applications query result — count:', count, 'error:', error, 'rows:', data?.length);
    if (error) throw error;

    res.json({ applications: data || [], total: count || 0, page: pageNum, limit: limitNum, total_pages: Math.ceil((count || 0) / limitNum) });
  } catch (err) {
    console.error('Failed to list employer applications:', err);
    res.status(500).json({ error: 'Failed to list applications' });
  }
});

// GET /api/applications/:id
router.get('/:id', async (req, res) => {
  try {
    const { data, error } = await supabaseAdmin.from('applications').select('*, job:jobs(*, employer:employer_profiles(*)), candidate:candidate_profiles(*)').eq('id', req.params.id).single();
    if (error || !data) return res.status(404).json({ error: 'Application not found' });
    if (req.user.role === 'candidate') {
      const cid = await getCandidateId(req.user.id);
      if (data.candidate_id !== cid) return res.status(403).json({ error: 'Not authorized' });
    }
    const { data: answers } = await supabaseAdmin.from('application_answers').select('*, question:screening_questions(*)').eq('application_id', req.params.id);
    res.json({ ...data, answers: answers || [] });
  } catch (err) { res.status(500).json({ error: 'Failed to get application' }); }
});

// PUT /api/applications/:id/status
router.put('/:id/status', async (req, res) => {
  try {
    if (req.user.role !== 'employer') return res.status(403).json({ error: 'Employer only' });
    const { status } = req.body;
    if (!['applied','under_review','shortlisted','interview','offered','rejected','hired'].includes(status))
      return res.status(400).json({ error: 'Invalid status' });
    const { data, error } = await supabaseAdmin.from('applications').update({ status, updated_at: new Date().toISOString() }).eq('id', req.params.id).select('*, job:jobs(*), candidate:candidate_profiles(*)').single();
    if (error) throw error;
    // Notify candidate
    const cand = Array.isArray(data.candidate) ? data.candidate[0] : data.candidate;
    const job = Array.isArray(data.job) ? data.job[0] : data.job;
    if (cand?.user_id) {
      const msgs = { under_review:'Your application is under review', shortlisted:'You have been shortlisted!', interview:'Interview scheduled for your application', offered:'Congratulations! You received an offer!', rejected:'Your application status has been updated', hired:'Congratulations! You have been hired!' };
      const { data: cu } = await supabaseAdmin.from('candidate_profiles').select('user_id').eq('id', cand.id || data.candidate_id).single();
      if (cu?.user_id) await createNotification({ userId: cu.user_id, type: 'application_status', title: 'Application Update', message: msgs[status] || `Status: ${status}` });
    }
    res.json(data);
  } catch (err) { res.status(500).json({ error: 'Failed to update status' }); }
});

// PUT /api/applications/:id/notes
router.put('/:id/notes', async (req, res) => {
  try {
    if (req.user.role !== 'employer') return res.status(403).json({ error: 'Employer only' });
    const { employer_notes, employer_rating } = req.body;
    const { data, error } = await supabaseAdmin.from('applications').update({ employer_notes, employer_rating, updated_at: new Date().toISOString() }).eq('id', req.params.id).select('*, job:jobs(*)').single();
    if (error) throw error;
    res.json(data);
  } catch (err) { res.status(500).json({ error: 'Failed to update notes' }); }
});

export default router;