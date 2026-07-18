import { Router } from 'express';
import multer from 'multer';
import { requireAuth } from '../middleware/auth.js';
import { supabaseAdmin } from '../lib/supabase.js';

const router = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });
router.use(requireAuth);

async function getEmployerId(userId) {
  const { data } = await supabaseAdmin.from('employer_profiles').select('id').eq('user_id', userId).single();
  return data?.id || null;
}

router.get('/profile', async (req, res) => {
  try {
    const { data, error } = await supabaseAdmin.from('employer_profiles').select('*').eq('user_id', req.user.id).single();
    if (error?.code === 'PGRST116') {
      const { data: np } = await supabaseAdmin.from('employer_profiles').insert({ user_id: req.user.id, company_name: req.user.email }).select().single();
      return res.json(np);
    }
    if (error) throw error;
    res.json(data);
  } catch (err) { res.status(500).json({ error: 'Failed to get profile' }); }
});


// backup code for profile update, in case we want to allow employers to update their profile in the future
// router.put('/profile', async (req, res) => {
//   try {
//     const id = await getEmployerId(req.user.id);
//     if (!id) return res.status(404).json({ error: 'Profile not found' });
//     const { company_name, industry, company_size, website, description, founded_year, headquarters, linkedin_url } = req.body;
//     const { data, error } = await supabaseAdmin.from('employer_profiles')
//       .update({ company_name, industry, company_size, website, description, founded_year, headquarters, linkedin_url, updated_at: new Date().toISOString() })
//       .eq('id', id).select().single();
//     if (error) throw error;
//     res.json(data);
//   } catch (err) {
//     console.error('Failed to update profile:', err);
//      res.status(500).json({ error: 'Failed to update profile' }); 
//     }
// });


router.put('/profile', async (req, res) => {
  try {
    const id = await getEmployerId(req.user.id);
    if (!id) return res.status(404).json({ error: 'Profile not found' });
    const { company_name, industry, company_size, website, description, founded_year, headquarters, linkedin_url } = req.body;

    // Convert empty string to null for the integer column, so Postgres doesn't
    // try to cast "" to int (which throws 22P02)
    const cleanFoundedYear = founded_year === '' || founded_year === undefined ? null : parseInt(founded_year, 10);

    const { data, error } = await supabaseAdmin.from('employer_profiles')
      .update({
        company_name, industry, company_size, website, description,
        founded_year: cleanFoundedYear,
        headquarters, linkedin_url,
        updated_at: new Date().toISOString()
      })
      .eq('id', id).select().single();
    if (error) throw error;
    res.json(data);
  } catch (err) {
    console.error('Failed to update profile:', err);
    res.status(500).json({ error: 'Failed to update profile' });
  }
});

router.post('/upload-logo', upload.single('file'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'No file provided' });
    const id = await getEmployerId(req.user.id);
    if (!id) return res.status(404).json({ error: 'Profile not found' });
    const ext = req.file.originalname.split('.').pop();
    const path = `logos/${id}.${ext}`;
    const { error: upErr } = await supabaseAdmin.storage.from('logos').upload(path, req.file.buffer, { contentType: req.file.mimetype, upsert: true });
    if (upErr) throw upErr;
    const { data: { publicUrl } } = supabaseAdmin.storage.from('logos').getPublicUrl(path);
    await supabaseAdmin.from('employer_profiles').update({ logo_url: publicUrl }).eq('id', id);
    res.json({ url: publicUrl });
  } catch (err) { res.status(500).json({ error: 'Failed to upload logo' }); }
});

router.get('/dashboard', async (req, res) => {
  try {
    const id = await getEmployerId(req.user.id);
    if (!id) return res.status(404).json({ error: 'Profile not found' });
    const { data: myJobs } = await supabaseAdmin.from('jobs').select('id,status').eq('employer_id', id);
    const jobIds = (myJobs || []).map(j => j.id);
    const activeJobs = (myJobs || []).filter(j => j.status === 'active').length;
    if (!jobIds.length) return res.json({ total_jobs: 0, active_jobs: 0, total_applications: 0, shortlisted: 0, hired: 0, recent_applications: [], top_jobs: [] });
    const [apps, topJobs] = await Promise.all([
      supabaseAdmin.from('applications').select('*, candidate:candidate_profiles(*), job:jobs(*)').in('job_id', jobIds).order('applied_at', { ascending: false }),
      supabaseAdmin.from('jobs').select('*, employer:employer_profiles(*)').eq('employer_id', id).order('applications_count', { ascending: false }).limit(5),
    ]);
    const allApps = apps.data || [];
    const sc = allApps.reduce((a, ap) => { a[ap.status] = (a[ap.status] || 0) + 1; return a; }, {});
    res.json({
      total_jobs: myJobs?.length || 0, active_jobs: activeJobs,
      total_applications: allApps.length, shortlisted: sc.shortlisted || 0, hired: sc.hired || 0,
      recent_applications: allApps.slice(0, 5), top_jobs: topJobs.data || [],
    });
  } catch (err) { res.status(500).json({ error: 'Failed to get dashboard' }); }
});

router.get('/talent-pool', async (req, res) => {
  try {
    const id = await getEmployerId(req.user.id);
    if (!id) return res.json([]);
    const { data } = await supabaseAdmin.from('talent_pool').select('*, candidate:candidate_profiles(*)').eq('employer_id', id).order('added_at', { ascending: false });
    res.json(data || []);
  } catch (err) { res.status(500).json({ error: 'Failed to get talent pool' }); }
});

router.post('/talent-pool/:candidateId', async (req, res) => {
  try {
    const id = await getEmployerId(req.user.id);
    if (!id) return res.status(404).json({ error: 'Profile not found' });
    const { notes, tags } = req.body;
    const { data, error } = await supabaseAdmin.from('talent_pool')
      .upsert({ employer_id: id, candidate_id: req.params.candidateId, notes, tags })
      .select('*, candidate:candidate_profiles(*)').single();
    if (error) throw error;
    res.status(201).json(data);
  } catch (err) { res.status(500).json({ error: 'Failed to add to talent pool' }); }
});

router.delete('/talent-pool/:candidateId', async (req, res) => {
  try {
    const id = await getEmployerId(req.user.id);
    if (!id) return res.status(404).json({ error: 'Profile not found' });
    await supabaseAdmin.from('talent_pool').delete().eq('employer_id', id).eq('candidate_id', req.params.candidateId);
    res.json({ message: 'Removed from talent pool' });
  } catch (err) { res.status(500).json({ error: 'Failed to remove' }); }
});

export default router;
