import { Router } from 'express';
import multer from 'multer';
import { requireAuth } from '../middleware/auth.js';
import { supabaseAdmin } from '../lib/supabase.js';

const router = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });
router.use(requireAuth);

async function getCandidateId(userId) {
  const { data } = await supabaseAdmin.from('candidate_profiles').select('id').eq('user_id', userId).single();
  return data?.id || null;
}

async function recalcCompletion(candidateId) {
  const [profile, edu, exp, skills, resumes, prefs] = await Promise.all([
    supabaseAdmin.from('candidate_profiles').select('full_name,phone,location,bio,avatar_url,linkedin_url').eq('id', candidateId).single(),
    supabaseAdmin.from('education').select('id').eq('candidate_id', candidateId).limit(1),
    supabaseAdmin.from('experience').select('id').eq('candidate_id', candidateId).limit(1),
    supabaseAdmin.from('skills').select('id').eq('candidate_id', candidateId).limit(1),
    supabaseAdmin.from('resumes').select('id').eq('candidate_id', candidateId).limit(1),
    supabaseAdmin.from('candidate_preferences').select('id').eq('candidate_id', candidateId).single(),
  ]);
  let score = 10;
  const p = profile.data;
  if (p?.full_name) score += 15; if (p?.phone) score += 10;
  if (p?.location) score += 10; if (p?.bio) score += 10;
  if (p?.avatar_url) score += 5; if (p?.linkedin_url) score += 5;
  if (edu.data?.length) score += 15; if (exp.data?.length) score += 10;
  if (skills.data?.length) score += 5; if (resumes.data?.length) score += 10;
  if (prefs.data) score += 5;
  await supabaseAdmin.from('candidate_profiles').update({ profile_completion: Math.min(score, 100) }).eq('id', candidateId);
}

router.get('/profile', async (req, res) => {
  try {
    const { data, error } = await supabaseAdmin.from('candidate_profiles').select('*').eq('user_id', req.user.id).single();
    if (error?.code === 'PGRST116') {
      const { data: np } = await supabaseAdmin.from('candidate_profiles').insert({ user_id: req.user.id, profile_completion: 10 }).select().single();
      return res.json(np);
    }
    if (error) throw error;
    res.json(data);
  } catch (err) {
    console.log('Failed to get profile:', err);
     res.status(500).json({ error: 'Failed to get profile' });
     }
});

router.put('/profile', async (req, res) => {
  try {
    const id = await getCandidateId(req.user.id);
    if (!id) return res.status(404).json({ error: 'Profile not found' });
    const { full_name, phone, location, bio, linkedin_url, github_url, portfolio_url } = req.body;
    const { data, error } = await supabaseAdmin.from('candidate_profiles')
      .update({ full_name, phone, location, bio, linkedin_url, github_url, portfolio_url, updated_at: new Date().toISOString() })
      .eq('id', id).select().single();
    if (error) throw error;
    await recalcCompletion(id);
    res.json(data);
  } catch (err) { res.status(500).json({ error: 'Failed to update profile' }); }
});

router.post('/upload-avatar', upload.single('file'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'No file provided' });
    const id = await getCandidateId(req.user.id);
    if (!id) return res.status(404).json({ error: 'Profile not found' });
    const ext = req.file.originalname.split('.').pop();
    const path = `avatars/${id}.${ext}`;
    const { error: upErr } = await supabaseAdmin.storage.from('avatars').upload(path, req.file.buffer, { contentType: req.file.mimetype, upsert: true });
    if (upErr) throw upErr;
    const { data: { publicUrl } } = supabaseAdmin.storage.from('avatars').getPublicUrl(path);
    await supabaseAdmin.from('candidate_profiles').update({ avatar_url: publicUrl }).eq('id', id);
    await recalcCompletion(id);
    res.json({ url: publicUrl });
  } catch (err) { res.status(500).json({ error: 'Failed to upload avatar' }); }
});

router.get('/education', async (req, res) => {
  try {
    const id = await getCandidateId(req.user.id);
    if (!id) return res.json([]);
    const { data } = await supabaseAdmin.from('education').select('*').eq('candidate_id', id).order('start_year', { ascending: false });
    res.json(data || []);
  } catch (err) { res.status(500).json({ error: 'Failed to list education' }); }
});

router.post('/education', async (req, res) => {
  try {
    const { school, degree, field_of_study, start_year, end_year, grade } = req.body;
    if (!school) return res.status(400).json({ error: 'school is required' });
    const id = await getCandidateId(req.user.id);
    if (!id) return res.status(404).json({ error: 'Profile not found' });
    const { data, error } = await supabaseAdmin.from('education')
      .insert({ candidate_id: id, school, degree, field_of_study, start_year, end_year, grade }).select().single();
    if (error) throw error;
    await recalcCompletion(id);
    res.status(201).json(data);
  } catch (err) { res.status(500).json({ error: 'Failed to add education' }); }
});

router.put('/education/:id', async (req, res) => {
  try {
    const cid = await getCandidateId(req.user.id);
    if (!cid) return res.status(404).json({ error: 'Profile not found' });
    const { data, error } = await supabaseAdmin.from('education').update(req.body).eq('id', req.params.id).eq('candidate_id', cid).select().single();
    if (error) throw error;
    res.json(data);
  } catch (err) { res.status(500).json({ error: 'Failed to update education' }); }
});

router.delete('/education/:id', async (req, res) => {
  try {
    const cid = await getCandidateId(req.user.id);
    if (!cid) return res.status(404).json({ error: 'Profile not found' });
    await supabaseAdmin.from('education').delete().eq('id', req.params.id).eq('candidate_id', cid);
    await recalcCompletion(cid);
    res.json({ message: 'Education deleted' });
  } catch (err) { res.status(500).json({ error: 'Failed to delete education' }); }
});

router.get('/experience', async (req, res) => {
  try {
    const id = await getCandidateId(req.user.id);
    if (!id) return res.json([]);
    const { data } = await supabaseAdmin.from('experience').select('*').eq('candidate_id', id).order('start_date', { ascending: false });
    res.json(data || []);
  } catch (err) { res.status(500).json({ error: 'Failed to list experience' }); }
});

router.post('/experience', async (req, res) => {
  try {
    const { company, role, location, start_date, end_date, is_current, description } = req.body;
    if (!company || !role) return res.status(400).json({ error: 'company and role required' });
    const id = await getCandidateId(req.user.id);
    if (!id) return res.status(404).json({ error: 'Profile not found' });
    const { data, error } = await supabaseAdmin.from('experience')
      .insert({ candidate_id: id, company, role, location, start_date, end_date, is_current, description }).select().single();
    if (error) throw error;
    await recalcCompletion(id);
    res.status(201).json(data);
  } catch (err) { res.status(500).json({ error: 'Failed to add experience' }); }
});

router.put('/experience/:id', async (req, res) => {
  try {
    const cid = await getCandidateId(req.user.id);
    if (!cid) return res.status(404).json({ error: 'Profile not found' });
    const { data, error } = await supabaseAdmin.from('experience').update(req.body).eq('id', req.params.id).eq('candidate_id', cid).select().single();
    if (error) throw error;
    res.json(data);
  } catch (err) { res.status(500).json({ error: 'Failed to update experience' }); }
});

router.delete('/experience/:id', async (req, res) => {
  try {
    const cid = await getCandidateId(req.user.id);
    if (!cid) return res.status(404).json({ error: 'Profile not found' });
    await supabaseAdmin.from('experience').delete().eq('id', req.params.id).eq('candidate_id', cid);
    await recalcCompletion(cid);
    res.json({ message: 'Experience deleted' });
  } catch (err) { res.status(500).json({ error: 'Failed to delete experience' }); }
});

router.get('/skills', async (req, res) => {
  try {
    const id = await getCandidateId(req.user.id);
    if (!id) return res.json([]);
    const { data } = await supabaseAdmin.from('skills').select('*').eq('candidate_id', id).order('created_at');
    res.json(data || []);
  } catch (err) { res.status(500).json({ error: 'Failed to list skills' }); }
});

router.post('/skills', async (req, res) => {
  try {
    const { name, level } = req.body;
    if (!name) return res.status(400).json({ error: 'name required' });
    const id = await getCandidateId(req.user.id);
    if (!id) return res.status(404).json({ error: 'Profile not found' });
    const { data, error } = await supabaseAdmin.from('skills').insert({ candidate_id: id, name, level }).select().single();
    if (error) throw error;
    await recalcCompletion(id);
    res.status(201).json(data);
  } catch (err) { res.status(500).json({ error: 'Failed to add skill' }); }
});

router.delete('/skills/:id', async (req, res) => {
  try {
    const cid = await getCandidateId(req.user.id);
    if (!cid) return res.status(404).json({ error: 'Profile not found' });
    await supabaseAdmin.from('skills').delete().eq('id', req.params.id).eq('candidate_id', cid);
    res.json({ message: 'Skill deleted' });
  } catch (err) { res.status(500).json({ error: 'Failed to delete skill' }); }
});

router.get('/resumes', async (req, res) => {
  try {
    const id = await getCandidateId(req.user.id);
    if (!id) return res.json([]);
    const { data } = await supabaseAdmin.from('resumes').select('*').eq('candidate_id', id).order('created_at', { ascending: false });
    res.json(data || []);
  } catch (err) { res.status(500).json({ error: 'Failed to list resumes' }); }
});

router.post('/upload-resume', upload.single('file'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'No file provided' });
    const id = await getCandidateId(req.user.id);
    if (!id) return res.status(404).json({ error: 'Profile not found' });
    const filename = `${id}/${Date.now()}_${req.file.originalname}`;
    const { error: upErr } = await supabaseAdmin.storage.from('resumes').upload(filename, req.file.buffer, { contentType: req.file.mimetype });
    if (upErr) throw upErr;
    const { data: { publicUrl } } = supabaseAdmin.storage.from('resumes').getPublicUrl(filename);
    const { data, error } = await supabaseAdmin.from('resumes')
      .insert({ candidate_id: id, file_url: publicUrl, file_name: req.file.originalname, is_primary: false }).select().single();
    if (error) throw error;
    await recalcCompletion(id);
    res.status(201).json(data);
  } catch (err) {
    console.error('Failed to upload resume:', err);
     res.status(500).json({ error: 'Failed to upload resume' });
     }
});

router.delete('/resumes/:id', async (req, res) => {
  try {
    const cid = await getCandidateId(req.user.id);
    if (!cid) return res.status(404).json({ error: 'Profile not found' });
    await supabaseAdmin.from('resumes').delete().eq('id', req.params.id).eq('candidate_id', cid);
    res.json({ message: 'Resume deleted' });
  } catch (err) { res.status(500).json({ error: 'Failed to delete resume' }); }
});

router.get('/preferences', async (req, res) => {
  try {
    const id = await getCandidateId(req.user.id);
    if (!id) return res.json({});
    const { data, error } = await supabaseAdmin.from('candidate_preferences').select('*').eq('candidate_id', id).single();
    if (error?.code === 'PGRST116') return res.json({});
    if (error) throw error;
    res.json(data);
  } catch (err) { res.status(500).json({ error: 'Failed to get preferences' }); }
});

router.put('/preferences', async (req, res) => {
  try {
    const id = await getCandidateId(req.user.id);
    if (!id) return res.status(404).json({ error: 'Profile not found' });
    const { data: ex } = await supabaseAdmin.from('candidate_preferences').select('id').eq('candidate_id', id).single();
    let result;
    if (ex) {
      result = await supabaseAdmin.from('candidate_preferences').update(req.body).eq('candidate_id', id).select().single();
    } else {
      result = await supabaseAdmin.from('candidate_preferences').insert({ candidate_id: id, ...req.body }).select().single();
    }
    if (result.error) throw result.error;
    await recalcCompletion(id);
    res.json(result.data);
  } catch (err) {
     console.error('Failed to update preferences:', err);
     res.status(500).json({ error: 'Failed to update preferences' }); }
});

router.get('/dashboard', async (req, res) => {
  try {
    const id = await getCandidateId(req.user.id);
    if (!id) return res.status(404).json({ error: 'Profile not found' });
    const [apps, profile, jobs] = await Promise.all([
      supabaseAdmin.from('applications').select('*, job:jobs(*, employer:employer_profiles(*))').eq('candidate_id', id).order('applied_at', { ascending: false }),
      supabaseAdmin.from('candidate_profiles').select('profile_completion').eq('id', id).single(),
      supabaseAdmin.from('jobs').select('*, employer:employer_profiles(*)').eq('status', 'active').order('created_at', { ascending: false }).limit(6),
    ]);
    const applications = apps.data || [];
    const sc = applications.reduce((a, ap) => { a[ap.status] = (a[ap.status] || 0) + 1; return a; }, {});
    res.json({
      total_applications: applications.length,
      shortlisted: sc.shortlisted || 0,
      interviews: sc.interview || 0,
      offers: sc.offered || 0,
      profile_completion: profile.data?.profile_completion || 10,
      recent_applications: applications.slice(0, 5),
      recommended_jobs: jobs.data || [],
    });
  } catch (err) { res.status(500).json({ error: 'Failed to get dashboard' }); }
});

export default router;
