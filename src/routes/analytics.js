import { Router } from 'express';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { supabaseAdmin } from '../lib/supabase.js';

const router = Router();
router.use(requireAuth, requireRole('employer'));

async function getEmployerId(userId) {
  const { data } = await supabaseAdmin.from('employer_profiles').select('id').eq('user_id', userId).single();
  return data?.id || null;
}

router.get('/employer/overview', async (req, res) => {
  try {
    const eid = await getEmployerId(req.user.id);
    if (!eid) return res.status(404).json({ error: 'Employer profile not found' });
    const { data: myJobs } = await supabaseAdmin.from('jobs').select('id,status,views_count,applications_count').eq('employer_id', eid);
    const jobIds = (myJobs || []).map(j => j.id);
    const totalJobs = myJobs?.length || 0;
    const activeJobs = (myJobs || []).filter(j => j.status === 'active').length;
    const totalViews = (myJobs || []).reduce((s, j) => s + (j.views_count || 0), 0);
    const totalApps = (myJobs || []).reduce((s, j) => s + (j.applications_count || 0), 0);

    if (!jobIds.length) return res.json({ total_jobs: totalJobs, active_jobs: activeJobs, total_applications: 0, total_views: totalViews, shortlisted: 0, hired: 0, conversion_rate: 0, applications_this_week: 0, applications_last_week: 0 });

    const { data: apps } = await supabaseAdmin.from('applications').select('status,applied_at').in('job_id', jobIds);
    const allApps = apps || [];
    const sc = allApps.reduce((a, ap) => { a[ap.status] = (a[ap.status] || 0) + 1; return a; }, {});

    const now = new Date();
    const weekAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    const twoWeeksAgo = new Date(now.getTime() - 14 * 24 * 60 * 60 * 1000);
    const thisWeek = allApps.filter(a => new Date(a.applied_at) >= weekAgo).length;
    const lastWeek = allApps.filter(a => new Date(a.applied_at) >= twoWeeksAgo && new Date(a.applied_at) < weekAgo).length;

    res.json({
      total_jobs: totalJobs, active_jobs: activeJobs, total_applications: allApps.length, total_views: totalViews,
      shortlisted: sc.shortlisted || 0, hired: sc.hired || 0,
      conversion_rate: allApps.length ? Math.round(((sc.hired || 0) / allApps.length) * 100) : 0,
      applications_this_week: thisWeek, applications_last_week: lastWeek,
    });
  } catch (err) { res.status(500).json({ error: 'Failed to get analytics' }); }
});

router.get('/employer/jobs-performance', async (req, res) => {
  try {
    const eid = await getEmployerId(req.user.id);
    if (!eid) return res.status(404).json({ error: 'Not found' });
    const { data: jobs } = await supabaseAdmin.from('jobs').select('id,title,views_count,applications_count').eq('employer_id', eid).order('applications_count', { ascending: false }).limit(20);
    const jobIds = (jobs || []).map(j => j.id);
    if (!jobIds.length) return res.json([]);
    const { data: apps } = await supabaseAdmin.from('applications').select('job_id,status').in('job_id', jobIds);
    const result = (jobs || []).map(j => {
      const jobApps = (apps || []).filter(a => a.job_id === j.id);
      return { job_id: j.id, title: j.title, views: j.views_count || 0, applications: j.applications_count || 0, shortlisted: jobApps.filter(a => a.status === 'shortlisted').length, hired: jobApps.filter(a => a.status === 'hired').length };
    });
    res.json(result);
  } catch (err) { res.status(500).json({ error: 'Failed to get jobs performance' }); }
});

router.get('/employer/funnel', async (req, res) => {
  try {
    const eid = await getEmployerId(req.user.id);
    if (!eid) return res.status(404).json({ error: 'Not found' });
    const { data: myJobs } = await supabaseAdmin.from('jobs').select('id').eq('employer_id', eid);
    const jobIds = (myJobs || []).map(j => j.id);
    if (!jobIds.length) return res.json({ applied: 0, under_review: 0, shortlisted: 0, interview: 0, offered: 0, hired: 0, rejected: 0 });
    const { data: apps } = await supabaseAdmin.from('applications').select('status').in('job_id', jobIds);
    const sc = (apps || []).reduce((a, ap) => { a[ap.status] = (a[ap.status] || 0) + 1; return a; }, {});
    res.json({ applied: sc.applied || 0, under_review: sc.under_review || 0, shortlisted: sc.shortlisted || 0, interview: sc.interview || 0, offered: sc.offered || 0, hired: sc.hired || 0, rejected: sc.rejected || 0 });
  } catch (err) { res.status(500).json({ error: 'Failed to get funnel' }); }
});

router.get('/employer/insights', async (req, res) => {
  try {
    const eid = await getEmployerId(req.user.id);
    if (!eid) return res.status(404).json({ error: 'Not found' });
    const { data: myJobs } = await supabaseAdmin.from('jobs').select('id,title,applications_count,views_count,status').eq('employer_id', eid);
    const jobIds = (myJobs || []).map(j => j.id);
    const insights = [];

    const lowAppJobs = (myJobs || []).filter(j => j.status === 'active' && (j.applications_count || 0) < 5);
    if (lowAppJobs.length > 0) insights.push({ type: 'warning', title: 'Low Application Rate', description: `${lowAppJobs.length} active job(s) have fewer than 5 applications. Consider boosting visibility.`, action: 'Boost Job' });

    const { data: apps } = jobIds.length ? await supabaseAdmin.from('applications').select('status').in('job_id', jobIds) : { data: [] };
    const hired = (apps || []).filter(a => a.status === 'hired').length;
    const total = (apps || []).length;
    if (total > 10 && hired / total < 0.05) insights.push({ type: 'info', title: 'Improve Job Descriptions', description: 'Your hire rate is below 5%. Detailed job descriptions attract better candidates.', action: 'Edit Job' });
    if ((myJobs || []).filter(j => j.status === 'active').length === 0) insights.push({ type: 'warning', title: 'No Active Jobs', description: 'You have no active job postings. Post a job to start receiving applications.', action: 'Post Job' });
    insights.push({ type: 'success', title: 'Profile Tips', description: 'Companies with complete profiles get 3x more applications. Add your logo and description.', action: 'Complete Profile' });

    // Top skills from recent applications
    const { data: skillApps } = jobIds.length ? await supabaseAdmin.from('applications').select('candidate_id').in('job_id', jobIds).limit(50) : { data: [] };
    const candidateIds = [...new Set((skillApps || []).map(a => a.candidate_id))];
    let topSkills = [];
    if (candidateIds.length) {
      const { data: skillRows } = await supabaseAdmin.from('skills').select('name').in('candidate_id', candidateIds);
      const skillCounts = (skillRows || []).reduce((a, s) => { a[s.name] = (a[s.name] || 0) + 1; return a; }, {});
      topSkills = Object.entries(skillCounts).sort((a, b) => b[1] - a[1]).slice(0, 10).map(([skill, count]) => ({ skill, count }));
    }

    res.json({ insights, top_skills: topSkills });
  } catch (err) { res.status(500).json({ error: 'Failed to get insights' }); }
});

export default router;
