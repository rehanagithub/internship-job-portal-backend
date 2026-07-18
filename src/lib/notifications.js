import { supabaseAdmin } from './supabase.js';
import { io } from '../server.js';

export async function createNotification({ userId, type, title, message }) {
  try {
    const { data, error } = await supabaseAdmin
      .from('notifications')
      .insert({ user_id: userId, type, title, message, is_read: false })
      .select()
      .single();

    if (!error && data) {
      // Real-time push via Socket.io
      io.to(`user:${userId}`).emit('notification', data);
    }
  } catch (err) {
    console.error('Failed to create notification:', err);
  }
}
