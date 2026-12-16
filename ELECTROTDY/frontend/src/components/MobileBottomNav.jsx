import { Home, Search, ShoppingBag, FileSpreadsheet, User, GraduationCap } from 'lucide-react';
import { useAuth } from '../context/AuthContext';

function MobileBottomNav({ 
  currentView, 
  onNavigate, 
  cartCount, 
  onOpenCart,
  onOpenAuthModal
}) {
  const { user, signInWithGoogle, canAccessCoordinatorHub } = useAuth();

  const handleOpenSearch = () => {
    onNavigate('catalog');
    window.scrollTo({ top: 0, behavior: 'smooth' });
    setTimeout(() => {
      document.querySelector('.header-search-input')?.focus();
    }, 100);
  };

  return (
    <div className="mobile-bottom-nav">
      <button 
        className={`mobile-nav-item ${currentView === 'catalog' ? 'active' : ''}`}
        onClick={() => onNavigate('catalog')}
      >
        <Home size={20} />
        <span>Store</span>
      </button>

      <button 
        className="mobile-nav-item"
        onClick={handleOpenSearch}
      >
        <Search size={20} />
        <span>Search</span>
      </button>

      {canAccessCoordinatorHub ? (
        <button 
          className={`mobile-nav-item ${currentView === 'coordinator' ? 'active' : ''}`}
          onClick={() => onNavigate('coordinator')}
          title="Campus Coordinator Dashboard"
        >
          <GraduationCap size={20} color={currentView === 'coordinator' ? 'var(--vivid)' : '#059669'} />
          <span style={{ color: '#059669', fontWeight: 700 }}>Hub</span>
        </button>
      ) : (
        <button 
          className={`mobile-nav-item ${currentView === 'bom-matcher' ? 'active' : ''}`}
          onClick={() => onNavigate('bom-matcher')}
        >
          <FileSpreadsheet size={20} />
          <span>BOM</span>
        </button>
      )}

      <button 
        className="mobile-nav-item mobile-cart-nav"
        onClick={onOpenCart}
      >
        <div className="mobile-nav-icon-wrap">
          <ShoppingBag size={20} />
          {cartCount > 0 && <span className="mobile-nav-badge">{cartCount > 99 ? '99+' : cartCount}</span>}
        </div>
        <span>Cart</span>
      </button>

      <button 
        className="mobile-nav-item"
        onClick={() => {
          if (onOpenAuthModal) {
            onOpenAuthModal();
          } else if (!user) {
            signInWithGoogle();
          }
        }}
      >
        {user && user.photoURL ? (
          <img src={user.photoURL} alt="User" className="mobile-nav-avatar" referrerPolicy="no-referrer" />
        ) : (
          <User size={20} />
        )}
        <span>{user ? 'Account' : 'Login'}</span>
      </button>
    </div>
  );
}

export default MobileBottomNav;
