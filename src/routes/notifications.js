import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { supabaseAdmin } from '../lib/supabase.js';

const router = Router();
router.use(requireAuth);

router.get('/', async (req, res) => {
  try {
    const { unread_only, page = '1', limit = '20' } = req.query;
    const pageNum = Math.max(1, parseInt(page));
    const limitNum = Math.min(100, parseInt(limit));
    const offset = (pageNum - 1) * limitNum;
    let query = supabaseAdmin.from('notifications').select('*', { count: 'exact' }).eq('user_id', req.user.id).order('created_at', { ascending: false });
    if (unread_only === 'true') query = query.eq('is_read', false);
    query = query.range(offset, offset + limitNum - 1);
    const { data, error, count } = await query;
    if (error) throw error;
    const { count: unreadCount } = await supabaseAdmin.from('notifications').select('*', { count: 'exact', head: true }).eq('user_id', req.user.id).eq('is_read', false);
    res.json({ notifications: data || [], total: count || 0, unread_count: unreadCount || 0 });
  } catch (err) { res.status(500).json({ error: 'Failed to get notifications' }); }
});

router.put('/read-all', async (req, res) => {
  try {
    await supabaseAdmin.from('notifications').update({ is_read: true }).eq('user_id', req.user.id).eq('is_read', false);
    res.json({ message: 'All notifications marked as read' });
  } catch (err) { res.status(500).json({ error: 'Failed to mark all read' }); }
});

router.put('/:id/read', async (req, res) => {
  try {
    await supabaseAdmin.from('notifications').update({ is_read: true }).eq('id', req.params.id).eq('user_id', req.user.id);
    res.json({ message: 'Notification marked as read' });
  } catch (err) { res.status(500).json({ error: 'Failed to mark notification read' }); }
});

export default router;
