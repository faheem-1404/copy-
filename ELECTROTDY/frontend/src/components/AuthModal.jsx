import { useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { X, Sparkles, AlertCircle } from 'lucide-react';

function AuthModal({ isOpen, onClose }) {
  const { user, signInWithGoogle, logOut, authError, clearAuthError, googleAvailability } = useAuth();
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [localError, setLocalError] = useState('');

  const googleBlocked = Boolean(googleAvailability?.known && !googleAvailability?.authorized);

  if (!isOpen) return null;

  const handleGoogleLogin = async () => {
    setIsSigningIn(true);
    setLocalError('');
    if (clearAuthError) clearAuthError();
    try {
      await signInWithGoogle();
      onClose();
    } catch (err) {
      console.warn('Google Auth popup notice:', err);
      setLocalError(err.message || 'Google sign-in window closed or blocked. Please try again.');
    } finally {
      setIsSigningIn(false);
    }
  };



  return (
    <div className="drawer-backdrop" onClick={onClose} style={{ zIndex: 1100 }}>
      <div 
        className="auth-modal-card" 
        onClick={(e) => e.stopPropagation()}
        style={{
          width: '100%',
          maxWidth: '460px',
          margin: 'auto',
          background: '#0d1117',
          border: '1px solid rgba(255, 255, 255, 0.12)',
          borderRadius: '16px',
          padding: '1.75rem',
          boxShadow: '0 20px 50px rgba(0,0,0,0.8), 0 0 30px rgba(16, 185, 129, 0.15)',
          color: '#ffffff',
          position: 'relative',
        }}
      >
        {/* Close Button */}
        <button
          type="button"
          onClick={onClose}
          style={{
            position: 'absolute',
            top: '1rem',
            right: '1rem',
            background: 'rgba(255,255,255,0.06)',
            border: 'none',
            color: '#94a3b8',
            borderRadius: '50%',
            width: '32px',
            height: '32px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            cursor: 'pointer',
          }}
        >
          <X size={18} />
        </button>

        {user ? (
          /* Already Logged In View */
          <div style={{ textAlign: 'center', padding: '1rem 0' }}>
            {user.photoURL ? (
              <img 
                src={user.photoURL} 
                alt={user.displayName || 'Maker'} 
                style={{ width: '64px', height: '64px', borderRadius: '50%', margin: '0 auto 1rem' }} 
              />
            ) : (
              <div 
                style={{ 
                  width: '64px', 
                  height: '64px', 
                  borderRadius: '50%', 
                  background: 'rgba(16,185,129,0.2)', 
                  color: '#10b981', 
                  fontSize: '1.5rem', 
                  fontWeight: '800',
                  display: 'flex', 
                  alignItems: 'center', 
                  justifyContent: 'center',
                  margin: '0 auto 1rem' 
                }}
              >
                {(user.displayName || 'M')[0].toUpperCase()}
              </div>
            )}
            <h3 style={{ fontSize: '1.25rem', fontWeight: '700', marginBottom: '0.25rem' }}>
              Logged in as {user.displayName || 'Campus Maker'}
            </h3>
            <p style={{ fontSize: '0.85rem', color: '#94a3b8', marginBottom: '1.5rem' }}>
              {user.email || 'Campus Profile Active'}
            </p>
            <button
              type="button"
              onClick={() => { logOut(); onClose(); }}
              style={{
                width: '100%',
                padding: '0.75rem',
                borderRadius: '8px',
                background: 'rgba(239, 68, 68, 0.15)',
                border: '1px solid rgba(239, 68, 68, 0.3)',
                color: '#f87171',
                fontWeight: '600',
                cursor: 'pointer',
              }}
            >
              Sign Out
            </button>
          </div>
        ) : (
          /* Login Form Options */
          <div>
            <div style={{ marginBottom: '1.25rem' }}>
              <span style={{ 
                fontSize: '0.72rem', 
                fontWeight: '700', 
                color: '#10b981', 
                letterSpacing: '0.05em', 
                textTransform: 'uppercase',
                display: 'inline-block',
                marginBottom: '0.35rem'
              }}>
                <Sparkles size={12} style={{ display: 'inline', marginRight: 4 }} />
                Maker Account Login
              </span>
              <h3 style={{ fontSize: '1.35rem', fontWeight: '700', margin: 0 }}>
                Sign in to ELECTRODY
              </h3>
              <p style={{ fontSize: '0.85rem', color: '#94a3b8', marginTop: '0.25rem' }}>
                Access lab quotes, campus delivery & 1-click orders
              </p>
            </div>

            {/* Google Sign In Button */}
            {googleBlocked ? (
              <div
                style={{
                  padding: '0.85rem 0.95rem',
                  borderRadius: '10px',
                  background: 'rgba(245, 158, 11, 0.1)',
                  border: '1px solid rgba(245, 158, 11, 0.32)',
                  marginBottom: '1.25rem',
                  fontSize: '0.8rem',
                  lineHeight: 1.5,
                  color: '#fcd34d',
                }}
              >
                <strong style={{ display: 'block', marginBottom: '0.3rem', fontSize: '0.85rem' }}>
                  Google Sign-In not enabled on this domain
                </strong>
                <span style={{ color: '#d6d3d1' }}>
                  Add <code style={{ background: 'rgba(255,255,255,0.1)', padding: '1px 5px', borderRadius: '4px' }}>{googleAvailability.hostname}</code>{' '}
                  in Firebase Console &rarr; Authentication &rarr; Settings &rarr; Authorized domains.
                  Meanwhile, use Instant Campus Sign-in below — it needs no Google account.
                </span>
              </div>
            ) : (
              <button
                type="button"
                onClick={handleGoogleLogin}
                disabled={isSigningIn}
                style={{
                  width: '100%',
                  padding: '0.85rem',
                  borderRadius: '10px',
                  background: '#ffffff',
                  color: '#000000',
                  border: 'none',
                  fontWeight: '700',
                  fontSize: '0.95rem',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '0.65rem',
                  cursor: 'pointer',
                  boxShadow: '0 4px 12px rgba(255,255,255,0.1)',
                  transition: 'all 0.2s',
                  marginBottom: '1.25rem',
                }}
              >
                <svg viewBox="0 0 24 24" width="20" height="20">
                  <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/>
                  <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/>
                  <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"/>
                  <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"/>
                </svg>
                <span>{isSigningIn ? 'Connecting to Google...' : 'Continue with Google'}</span>
              </button>
            )}

            {/* Error notice if Google fails */}
            {!googleBlocked && (localError || authError) && (
              <div 
                style={{
                  padding: '0.65rem 0.85rem',
                  borderRadius: '8px',
                  background: 'rgba(239, 68, 68, 0.12)',
                  border: '1px solid rgba(239, 68, 68, 0.3)',
                  color: '#f87171',
                  fontSize: '0.8rem',
                  marginBottom: '1.25rem',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '0.5rem',
                }}
              >
                <AlertCircle size={16} flexShrink={0} />
                <span>{localError || authError}</span>
              </div>
            )}

          </div>
        )}
      </div>
    </div>
  );
}

export default AuthModal;
