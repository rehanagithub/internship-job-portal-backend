import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { supabaseAdmin } from '../lib/supabase.js';
import { io } from '../server.js';

const router = Router();
router.use(requireAuth);

// Helper: Supabase embeds can come back as an object OR a single-item array
// depending on the relationship/join shape. This normalizes either case.
function firstOf(value) {
  return Array.isArray(value) ? value[0] : value;
}

router.get('/:applicationId', async (req, res) => {
  try {
    const { data, error } = await supabaseAdmin
      .from('messages')
      .select('*')
      .eq('application_id', req.params.applicationId)
      .order('created_at', { ascending: true });
    if (error) throw error;

    // Mark as read (messages sent by the other person, not by me)
    await supabaseAdmin
      .from('messages')
      .update({ is_read: true })
      .eq('application_id', req.params.applicationId)
      .neq('sender_id', req.user.id);

    res.json(data || []);
  } catch (err) {
    console.error('Failed to get messages:', err);
    res.status(500).json({ error: 'Failed to get messages' });
  }
});

router.post('/:applicationId', async (req, res) => {
  try {
    const { content } = req.body;
    if (!content) return res.status(400).json({ error: 'content required' });

    const { data: app, error: appError } = await supabaseAdmin
      .from('applications')
      .select('candidate:candidate_profiles(user_id), job:jobs(employer:employer_profiles(user_id))')
      .eq('id', req.params.applicationId)
      .single();

    if (appError || !app) {
      console.error('Application lookup failed:', appError);
      return res.status(404).json({ error: 'Application not found' });
    }

    const candidate = firstOf(app.candidate);
    const job = firstOf(app.job);
    const employer = firstOf(job?.employer);

    const candidateUserId = candidate?.user_id;
    const employerUserId = employer?.user_id;

    if (!candidateUserId || !employerUserId) {
      console.error('Missing profile link for application:', {
        applicationId: req.params.applicationId,
        candidateUserId,
        employerUserId,
        rawCandidate: app.candidate,
        rawJob: app.job,
      });
      return res.status(400).json({
        error: !candidateUserId
          ? 'Candidate profile is missing for this application'
          : 'Employer profile is missing for this job',
      });
    }

    const recipientId = req.user.id === candidateUserId ? employerUserId : candidateUserId;

    if (req.user.id !== candidateUserId && req.user.id !== employerUserId) {
      return res.status(403).json({ error: 'Not authorized to message on this application' });
    }

    const { data, error } = await supabaseAdmin
      .from('messages')
      .insert({
        sender_id: req.user.id,
        recipient_id: recipientId,
        application_id: req.params.applicationId,
        content,
      })
      .select()
      .single();
    if (error) throw error;

    // Real-time push (guarded in case io isn't ready for some reason)
    if (io) io.to(`user:${recipientId}`).emit('message', data);

    res.status(201).json(data);
  } catch (err) {
    console.error('Failed to send message:', err);
    res.status(500).json({ error: 'Failed to send message' });
  }
});

export default router;