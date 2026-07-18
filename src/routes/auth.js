import { Router } from 'express';
import { supabaseAdmin } from '../lib/supabase.js';
import { requireAuth } from '../middleware/auth.js';

const router = Router();

// POST /api/auth/register => backup of the original register route, kept for reference
// router.post('/register', async (req, res) => {
//   try {
//     const { email, password, role, full_name, company_name } = req.body;
//     if (!email || !password || !role || !full_name)
//       return res.status(400).json({ error: 'email, password, role and full_name are required' });
//     if (!['candidate', 'employer'].includes(role))
//       return res.status(400).json({ error: 'role must be candidate or employer' });
//     if (password.length < 8)
//       return res.status(400).json({ error: 'password must be at least 8 characters' });

//     const { data, error } = await supabaseAdmin.auth.signUp({
//       email, password,
//       options: { data: { role, full_name, company_name } },
//     });
//     if (error) return res.status(400).json({ error: error.message });
//     if (!data.user) return res.status(400).json({ error: 'Registration failed' });

//     if (role === 'candidate') {
//       await supabaseAdmin.from('candidate_profiles').insert({
//         user_id: data.user.id, full_name, profile_completion: 10
//       });
//     } else {
//       await supabaseAdmin.from('employer_profiles').insert({
//         user_id: data.user.id, company_name: company_name || full_name
//       });
//     }

//     res.status(201).json({
//       user: { id: data.user.id, email: data.user.email, role, email_confirmed: !!data.user.email_confirmed_at, created_at: data.user.created_at },
//       access_token: data.session?.access_token || '',
//       refresh_token: data.session?.refresh_token || '',
//       message: data.session ? 'Registered successfully' : 'Please verify your email',
//     });
//   } catch (err) {
//     console.error('Register error:', err);
//     res.status(500).json({ error: 'Registration failed' });
//   }
// });


// POST /api/auth/register
// router.post('/register', async (req, res) => {
//   try {
//     const { email, password, role, full_name, company_name } = req.body;
//     if (!email || !password || !role || !full_name)
//       return res.status(400).json({ error: 'email, password, role and full_name are required' });
//     if (!['candidate', 'employer'].includes(role))
//       return res.status(400).json({ error: 'role must be candidate or employer' });
//     if (password.length < 8)
//       return res.status(400).json({ error: 'password must be at least 8 characters' });

//     const { data, error } = await supabaseAdmin.auth.signUp({
//       email, password,
//       options: { data: { role, full_name, company_name } },
//     });
//     if (error) return res.status(400).json({ error: error.message });
//     if (!data.user) return res.status(400).json({ error: 'Registration failed' });

//     // Skip OTP/email verification — force-confirm the user immediately
//     await supabaseAdmin.auth.admin.updateUserById(data.user.id, { email_confirm: true });

//     // signUp() won't return a session while "Confirm email" is ON in Supabase,
//     // so sign in right away to get a valid access/refresh token pair
//     let session = data.session;
//     if (!session) {
//       const { data: signInData, error: signInError } = await supabaseAdmin.auth.signInWithPassword({ email, password });
//       if (signInError) return res.status(400).json({ error: signInError.message });
//       session = signInData.session;
//     }

//     if (role === 'candidate') {
//       await supabaseAdmin.from('candidate_profiles').insert({
//         user_id: data.user.id, full_name, profile_completion: 10
//       });
//     } else {
//       await supabaseAdmin.from('employer_profiles').insert({
//         user_id: data.user.id, company_name: company_name || full_name
//       });
//     }

//     res.status(201).json({
//       user: { id: data.user.id, email: data.user.email, role, email_confirmed: true, created_at: data.user.created_at },
//       access_token: session.access_token,
//       refresh_token: session.refresh_token,
//       message: 'Registered successfully',
//     });
//   } catch (err) {
//     console.error('Register error:', err);
//     res.status(500).json({ error: 'Registration failed' });
//   }
// });


// POST /api/auth/register
router.post('/register', async (req, res) => {
  try {
    const { email, password, role, full_name, company_name } = req.body;
    if (!email || !password || !role || !full_name)
      return res.status(400).json({ error: 'email, password, role and full_name are required' });
    if (!['candidate', 'employer'].includes(role))
      return res.status(400).json({ error: 'role must be candidate or employer' });
    if (password.length < 8)
      return res.status(400).json({ error: 'password must be at least 8 characters' });

    // admin.createUser does NOT send any email — no rate limit risk
    const { data, error } = await supabaseAdmin.auth.admin.createUser({
      email,
      password,
      email_confirm: true, // mark as confirmed immediately, no OTP needed
      user_metadata: { role, full_name, company_name },
    });
    if (error) return res.status(400).json({ error: error.message });
    if (!data.user) return res.status(400).json({ error: 'Registration failed' });

    // Sign in right away to get a real session/tokens
    const { data: signInData, error: signInError } = await supabaseAdmin.auth.signInWithPassword({ email, password });
    if (signInError) return res.status(400).json({ error: signInError.message });

    if (role === 'candidate') {
      await supabaseAdmin.from('candidate_profiles').insert({
        user_id: data.user.id, full_name, profile_completion: 10
      });
    } else {
      await supabaseAdmin.from('employer_profiles').insert({
        user_id: data.user.id, company_name: company_name || full_name
      });
    }

    res.status(201).json({
      user: { id: data.user.id, email: data.user.email, role, email_confirmed: true, created_at: data.user.created_at },
      access_token: signInData.session.access_token,
      refresh_token: signInData.session.refresh_token,
      message: 'Registered successfully',
    });
  } catch (err) {
    console.error('Register error:', err);
    res.status(500).json({ error: 'Registration failed' });
  }
});

// POST /api/auth/login
router.post('/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) return res.status(400).json({ error: 'email and password required' });
    const { data, error } = await supabaseAdmin.auth.signInWithPassword({ email, password });
    if (error || !data.user) return res.status(401).json({ error: error?.message || 'Invalid credentials' });
    const role = data.user.user_metadata?.role || 'candidate';
    res.json({
      user: { id: data.user.id, email: data.user.email, role, email_confirmed: !!data.user.email_confirmed_at, created_at: data.user.created_at },
      access_token: data.session.access_token,
      refresh_token: data.session.refresh_token,
    });
  } catch (err) {
    console.error('Login error:', err);
    res.status(500).json({ error: 'Login failed' });
  }
});

// POST /api/auth/verify-otp
router.post('/verify-otp', async (req, res) => {
  try {
    const { email, token, type } = req.body;
    if (!email || !token || !type) return res.status(400).json({ error: 'email, token, type required' });
    const { data, error } = await supabaseAdmin.auth.verifyOtp({ email, token, type });
    if (error || !data.user) return res.status(400).json({ error: error?.message || 'OTP verification failed' });
    const role = data.user.user_metadata?.role || 'candidate';
    res.json({
      user: { id: data.user.id, email: data.user.email, role, email_confirmed: true, created_at: data.user.created_at },
      access_token: data.session?.access_token || '',
      refresh_token: data.session?.refresh_token || '',
    });
  } catch (err) {
    console.error('Verify OTP error:', err);
    res.status(500).json({ error: 'OTP verification failed' });
  }
});

// POST /api/auth/resend-otp
router.post('/resend-otp', async (req, res) => {
  try {
    const { email } = req.body;
    if (!email) return res.status(400).json({ error: 'email required' });
    const { error } = await supabaseAdmin.auth.resend({ type: 'signup', email });
    if (error) return res.status(400).json({ error: error.message });
    res.json({ message: 'OTP sent successfully' });
  } catch (err) {
    res.status(500).json({ error: 'Failed to resend OTP' });
  }
});

// POST /api/auth/forgot-password
router.post('/forgot-password', async (req, res) => {
  try {
    const { email } = req.body;
    if (!email) return res.status(400).json({ error: 'email required' });
    const { error } = await supabaseAdmin.auth.resetPasswordForEmail(email, {
      redirectTo: `${process.env.FRONTEND_URL || ''}/reset-password`,
    });
    if (error) return res.status(400).json({ error: error.message });
    res.json({ message: 'Password reset email sent' });
  } catch (err) {
    res.status(500).json({ error: 'Failed to send reset email' });
  }
});

// POST /api/auth/reset-password
router.post('/reset-password', async (req, res) => {
  try {
    const { access_token, refresh_token, password } = req.body;
    if (!access_token || !refresh_token || !password)
      return res.status(400).json({ error: 'access_token, refresh_token and password required' });
    const { data: sessionData, error: sessionError } = await supabaseAdmin.auth.setSession({ access_token, refresh_token });
    if (sessionError || !sessionData.user) return res.status(400).json({ error: 'Invalid session' });
    const { error } = await supabaseAdmin.auth.admin.updateUserById(sessionData.user.id, { password });
    if (error) return res.status(400).json({ error: error.message });
    res.json({ message: 'Password reset successfully' });
  } catch (err) {
    res.status(500).json({ error: 'Failed to reset password' });
  }
});

// POST /api/auth/logout
router.post('/logout', async (req, res) => {
  try {
    const token = req.headers.authorization?.split(' ')[1];
    if (token) await supabaseAdmin.auth.admin.signOut(token);
    res.json({ message: 'Logged out' });
  } catch (err) {
    res.json({ message: 'Logged out' });
  }
});

// GET /api/auth/me
router.get('/me', requireAuth, async (req, res) => {
  res.json({ id: req.user.id, email: req.user.email, role: req.user.role, email_confirmed: true, created_at: new Date().toISOString() });
});

export default router;
