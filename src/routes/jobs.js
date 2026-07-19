import { Router } from 'express';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { supabaseAdmin } from '../lib/supabase.js';

const router = Router();

async function getEmployerId(userId) {
  const { data } = await supabaseAdmin.from('employer_profiles').select('id').eq('user_id', userId).single();
  return data?.id || null;
}
async function getCandidateId(userId) {
  const { data } = await supabaseAdmin.from('candidate_profiles').select('id').eq('user_id', userId).single();
  return data?.id || null;
}

// GET /api/jobs (public, search/filter)
router.get('/', async (req, res) => {
  try {
    const { search, job_type, location, category, work_mode, salary_min, salary_max, duration, page = '1', limit = '20', sort = 'created_at' } = req.query;
    const pageNum = Math.max(1, parseInt(page));
    const limitNum = Math.min(100, Math.max(1, parseInt(limit)));
    const offset = (pageNum - 1) * limitNum;

    let query = supabaseAdmin.from('jobs').select('*, employer:employer_profiles(*)', { count: 'exact' }).eq('status', 'active');
    if (search) query = query.or(`title.ilike.%${search}%,description.ilike.%${search}%,category.ilike.%${search}%`);
    if (job_type) query = query.eq('job_type', job_type);
    if (location) query = query.ilike('location', `%${location}%`);
    if (category) query = query.ilike('category', `%${category}%`);
    if (work_mode) query = query.eq('work_mode', work_mode);
    if (salary_min) query = query.gte('salary_min', parseInt(salary_min));
    if (salary_max) query = query.lte('salary_max', parseInt(salary_max));
    if (duration) query = query.ilike('duration', `%${duration}%`);
    const validSort = ['created_at','salary_min','applications_count','views_count'];
    query = query.order(validSort.includes(sort) ? sort : 'created_at', { ascending: false }).range(offset, offset + limitNum - 1);

    const { data, error, count } = await query;
    if (error) throw error;
    res.json({ jobs: data || [], total: count || 0, page: pageNum, limit: limitNum, total_pages: Math.ceil((count || 0) / limitNum) });
  } catch (err) { res.status(500).json({ error: 'Failed to list jobs' }); }
});

// GET /api/jobs/employer/mine
router.get('/employer/mine', requireAuth, requireRole('employer'), async (req, res) => {
  try {
    const id = await getEmployerId(req.user.id);
    if (!id) return res.status(404).json({ error: 'Employer profile not found' });
    const { status, page = '1', limit = '20' } = req.query;
    const pageNum = Math.max(1, parseInt(page));
    const limitNum = Math.min(100, parseInt(limit));
    const offset = (pageNum - 1) * limitNum;
    let query = supabaseAdmin.from('jobs').select('*, employer:employer_profiles(*)', { count: 'exact' }).eq('employer_id', id);
    if (status) query = query.eq('status', status);
    query = query.order('created_at', { ascending: false }).range(offset, offset + limitNum - 1);
    const { data, error, count } = await query;
    if (error) throw error;
    res.json({ jobs: data || [], total: count || 0, page: pageNum, limit: limitNum, total_pages: Math.ceil((count || 0) / limitNum) });
  } catch (err) { res.status(500).json({ error: 'Failed to list jobs' }); }
});

// GET /api/jobs/:id
router.get('/:id', async (req, res) => {
  try {
    const { data: job, error } = await supabaseAdmin.from('jobs').select('*, employer:employer_profiles(*)').eq('id', req.params.id).single();
    if (error || !job) return res.status(404).json({ error: 'Job not found' });
    await supabaseAdmin.from('jobs').update({ views_count: (job.views_count || 0) + 1 }).eq('id', req.params.id);
    const { data: questions } = await supabaseAdmin.from('screening_questions').select('*').eq('job_id', req.params.id);
    let has_applied = false, is_saved = false;
    const token = req.headers.authorization?.split(' ')[1];
    if (token) {
      const { data: { user } } = await supabaseAdmin.auth.getUser(token);
      if (user) {
        const cid = await getCandidateId(user.id);
        if (cid) {
          const [a, s] = await Promise.all([
            supabaseAdmin.from('applications').select('id').eq('job_id', req.params.id).eq('candidate_id', cid).single(),
            supabaseAdmin.from('saved_jobs').select('id').eq('job_id', req.params.id).eq('candidate_id', cid).single(),
          ]);
          has_applied = !a.error; is_saved = !s.error;
        }
      }
    }
    res.json({ ...job, screening_questions: questions || [], has_applied, is_saved });
  } catch (err) { res.status(500).json({ error: 'Failed to get job' }); }
});

// POST /api/jobs
// POST /api/jobs
router.post('/', requireAuth, requireRole('employer'), async (req, res) => {
  try {
    const id = await getEmployerId(req.user.id);
    if (!id) return res.status(404).json({ error: 'Employer profile not found' });
    const { title, description, job_type, location, work_mode, category, salary_min, salary_max, salary_currency, duration, experience_required, education_required, skills_required, perks, openings, expires_at, status } = req.body;
    if (!title || !description || !job_type) return res.status(400).json({ error: 'title, description, job_type required' });
    const { data, error } = await supabaseAdmin.from('jobs').insert({
      employer_id: id, title, description, job_type, location, work_mode, category,
      salary_min: salary_min === '' || salary_min === undefined ? null : salary_min,
      salary_max: salary_max === '' || salary_max === undefined ? null : salary_max,
      salary_currency: salary_currency || 'INR', duration, experience_required, education_required,
      skills_required: skills_required || [], perks: perks || [],
      openings: openings === '' || openings === undefined ? 1 : openings,
      expires_at: expires_at || null,
      status: status || 'active', views_count: 0, applications_count: 0,
    }).select('*, employer:employer_profiles(*)').single();
    if (error) throw error;
    res.status(201).json(data);
  } catch (err) {
    console.error('Failed to create job:', err);
    res.status(500).json({ error: 'Failed to create job' });
  }
});

// PUT /api/jobs/:id
router.put('/:id', requireAuth, requireRole('employer'), async (req, res) => {
  try {
    const id = await getEmployerId(req.user.id);
    if (!id) return res.status(404).json({ error: 'Employer profile not found' });
    const { data, error } = await supabaseAdmin.from('jobs').update({ ...req.body, updated_at: new Date().toISOString() }).eq('id', req.params.id).eq('employer_id', id).select('*, employer:employer_profiles(*)').single();
    if (error) throw error;
    res.json(data);
  } catch (err) { res.status(500).json({ error: 'Failed to update job' }); }
});

// DELETE /api/jobs/:id
router.delete('/:id', requireAuth, requireRole('employer'), async (req, res) => {
  try {
    const id = await getEmployerId(req.user.id);
    if (!id) return res.status(404).json({ error: 'Employer profile not found' });
    const { error } = await supabaseAdmin.from('jobs').delete().eq('id', req.params.id).eq('employer_id', id);
    if (error) throw error;
    res.json({ message: 'Job deleted' });
  } catch (err) { res.status(500).json({ error: 'Failed to delete job' }); }
});

// PUT /api/jobs/:id/status
router.put('/:id/status', requireAuth, requireRole('employer'), async (req, res) => {
  try {
    const id = await getEmployerId(req.user.id);
    if (!id) return res.status(404).json({ error: 'Employer profile not found' });
    const { status } = req.body;
    if (!['active','paused','closed','draft'].includes(status)) return res.status(400).json({ error: 'Invalid status' });
    const { data, error } = await supabaseAdmin.from('jobs').update({ status, updated_at: new Date().toISOString() }).eq('id', req.params.id).eq('employer_id', id).select('*, employer:employer_profiles(*)').single();
    if (error) throw error;
    res.json(data);
  } catch (err) { res.status(500).json({ error: 'Failed to update status' }); }
});

// POST /api/jobs/:id/duplicate
router.post('/:id/duplicate', requireAuth, requireRole('employer'), async (req, res) => {
  try {
    const id = await getEmployerId(req.user.id);
    if (!id) return res.status(404).json({ error: 'Employer profile not found' });
    const { data: orig, error: fe } = await supabaseAdmin.from('jobs').select('*').eq('id', req.params.id).eq('employer_id', id).single();
    if (fe || !orig) return res.status(404).json({ error: 'Job not found' });
    const { id: _id, created_at, updated_at, views_count, applications_count, shareable_url, slug, ...rest } = orig;
    const { data, error } = await supabaseAdmin.from('jobs').insert({ ...rest, title: `${orig.title} (Copy)`, status: 'draft', views_count: 0, applications_count: 0 }).select('*, employer:employer_profiles(*)').single();
    if (error) throw error;
    res.status(201).json(data);
  } catch (err) { res.status(500).json({ error: 'Failed to duplicate job' }); }
});

// GET /api/jobs/:id/screening-questions
router.get('/:id/screening-questions', async (req, res) => {
  try {
    const { data } = await supabaseAdmin.from('screening_questions').select('*').eq('job_id', req.params.id).order('created_at');
    res.json(data || []);
  } catch (err) { res.status(500).json({ error: 'Failed to list questions' }); }
});

// POST /api/jobs/:id/screening-questions
router.post('/:id/screening-questions', requireAuth, requireRole('employer'), async (req, res) => {
  try {
    const id = await getEmployerId(req.user.id);
    const { data: job } = await supabaseAdmin.from('jobs').select('id').eq('id', req.params.id).eq('employer_id', id).single();
    if (!job) return res.status(403).json({ error: 'Not authorized' });
    const { question, question_type, options, is_required } = req.body;
    if (!question) return res.status(400).json({ error: 'question required' });
    const { data, error } = await supabaseAdmin.from('screening_questions').insert({ job_id: req.params.id, question, question_type: question_type || 'text', options: options || [], is_required: is_required || false }).select().single();
    if (error) throw error;
    res.status(201).json(data);
  } catch (err) { res.status(500).json({ error: 'Failed to add question' }); }
});

// DELETE /api/jobs/:id/screening-questions/:questionId
router.delete('/:id/screening-questions/:questionId', requireAuth, requireRole('employer'), async (req, res) => {
  try {
    await supabaseAdmin.from('screening_questions').delete().eq('id', req.params.questionId).eq('job_id', req.params.id);
    res.json({ message: 'Question deleted' });
  } catch (err) { res.status(500).json({ error: 'Failed to delete question' }); }
});

export default router;
