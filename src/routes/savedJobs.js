import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { supabaseAdmin } from '../lib/supabase.js';

const router = Router();
router.use(requireAuth);

async function getCandidateId(userId) {
  const { data } = await supabaseAdmin.from('candidate_profiles').select('id').eq('user_id', userId).single();
  return data?.id || null;
}

router.get('/', async (req, res) => {
  try {
    const cid = await getCandidateId(req.user.id);
    if (!cid) return res.json([]);
    const { data } = await supabaseAdmin.from('saved_jobs').select('*, job:jobs(*, employer:employer_profiles(*))').eq('candidate_id', cid).order('created_at', { ascending: false });
    res.json(data || []);
  } catch (err) { res.status(500).json({ error: 'Failed to get saved jobs' }); }
});

router.post('/:jobId', async (req, res) => {
  try {
    const cid = await getCandidateId(req.user.id);
    if (!cid) return res.status(404).json({ error: 'Profile not found' });
    const { data, error } = await supabaseAdmin.from('saved_jobs').upsert({ candidate_id: cid, job_id: req.params.jobId }).select('*, job:jobs(*, employer:employer_profiles(*))').single();
    if (error) throw error;
    res.status(201).json(data);
  } catch (err) { res.status(500).json({ error: 'Failed to save job' }); }
});

router.delete('/:jobId', async (req, res) => {
  try {
    const cid = await getCandidateId(req.user.id);
    if (!cid) return res.status(404).json({ error: 'Profile not found' });
    await supabaseAdmin.from('saved_jobs').delete().eq('candidate_id', cid).eq('job_id', req.params.jobId);
    res.json({ message: 'Job unsaved' });
  } catch (err) { res.status(500).json({ error: 'Failed to unsave job' }); }
});

export default router;
