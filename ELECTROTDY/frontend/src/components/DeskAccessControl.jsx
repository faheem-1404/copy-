import React, { useState, useEffect } from 'react';
import {
  ShieldCheck,
  ShieldAlert,
  UserPlus,
  Trash2,
  Key,
  Check,
  X,
  Lock,
  Unlock,
  Users,
  GraduationCap,
  Edit3,
  Save,
  PlusCircle,
  Phone,
  Tag,
  Percent,
  Building,
  Store,
  Star,
  MapPin,
  Mail,
  FileText
} from 'lucide-react';
import {
  getStaffAccounts,
  updateStaffAccount,
  addStaffAccount,
  deleteStaffAccount,
  MASTER_OWNER_EMAIL,
  BANNED_EMAILS,
} from '../utils/accessControl';
import {
  getCoordinatorList,
  addCoordinator,
  updateCoordinator,
  deleteCoordinator,
  toggleCoordinatorActive,
} from '../config/coordinators';
import {
  getVendorList,
  addVendor,
  updateVendor,
  deleteVendor,
  toggleVendorActive,
  setPrimaryVendor,
} from '../config/vendors';

export default function DeskAccessControl({ user, showToast }) {
  // Navigation tabs: 'staff' | 'coordinators'
  const [activeTab, setActiveTab] = useState('staff');

  // Staff accounts state
  const [accounts, setAccounts] = useState([]);
  const [newEmail, setNewEmail] = useState('');
  const [newName, setNewName] = useState('');
  const [newSuperAdmin, setNewSuperAdmin] = useState(false);
  const [newDeskAccess, setNewDeskAccess] = useState(true);
  const [newCoordAccess, setNewCoordAccess] = useState(false);
  const [isAddingStaff, setIsAddingStaff] = useState(false);

  // College coordinators state
  const [coordinators, setCoordinators] = useState([]);
  const [isAddingCoord, setIsAddingCoord] = useState(false);
  const [coordForm, setCoordForm] = useState({
    name: '',
    email: '',
    college: '',
    shortCollege: '',
    promoCode: '',
    phone: '',
    commissionRate: 0.05,
  });

  // Coordinator editing state
  const [editingCoordEmail, setEditingCoordEmail] = useState(null);
  const [editCoordForm, setEditCoordForm] = useState({});

  // Vendors state
  const [vendors, setVendors] = useState([]);
  const [isAddingVendor, setIsAddingVendor] = useState(false);
  const [vendorForm, setVendorForm] = useState({
    name: '',
    email: '',
    company: '',
    phone: '',
    location: '',
    isPrimary: false,
    notes: '',
  });

  // Vendor editing state
  const [editingVendorEmail, setEditingVendorEmail] = useState(null);
  const [editVendorForm, setEditVendorForm] = useState({});

  const loadData = () => {
    const rawStaff = getStaffAccounts();
    setAccounts(rawStaff.filter((a) => !BANNED_EMAILS.some((b) => b.toLowerCase() === (a.email || '').toLowerCase())));

    const rawCoords = getCoordinatorList();
    setCoordinators(rawCoords.filter((c) => !BANNED_EMAILS.some((b) => b.toLowerCase() === (c.email || '').toLowerCase())));

    const rawVendors = getVendorList();
    setVendors(rawVendors.filter((v) => !BANNED_EMAILS.some((b) => b.toLowerCase() === (v.email || '').toLowerCase())));
  };

  useEffect(() => {
    // Actively purge banned emails from cloud & local storage on mount
    BANNED_EMAILS.forEach((banned) => {
      try {
        deleteStaffAccount(banned);
        deleteCoordinator(banned);
        deleteVendor(banned);
      } catch {}
    });
    loadData();
    const handleUpdate = () => loadData();
    window.addEventListener('electrody_access_changed', handleUpdate);
    window.addEventListener('electrody_coordinators_changed', handleUpdate);
    window.addEventListener('electrody_vendors_changed', handleUpdate);
    return () => {
      window.removeEventListener('electrody_access_changed', handleUpdate);
      window.removeEventListener('electrody_coordinators_changed', handleUpdate);
      window.removeEventListener('electrody_vendors_changed', handleUpdate);
    };
  }, []);

  // ── STAFF HANDLERS ──
  const handleToggleActive = (acc) => {
    if (acc.email.toLowerCase() === MASTER_OWNER_EMAIL.toLowerCase()) {
      showToast?.('Master Owner access cannot be revoked.', 'error');
      return;
    }
    const newActiveState = !acc.active;
    const next = updateStaffAccount(acc.email, { active: newActiveState });
    setAccounts(next);
    showToast?.(
      newActiveState
        ? `Access restored for ${acc.email}`
        : `Access REVOKED for ${acc.email} — rights removed immediately.`,
      newActiveState ? 'ok' : 'error'
    );
  };

  const handleTogglePermission = (acc, key) => {
    if (acc.email.toLowerCase() === MASTER_OWNER_EMAIL.toLowerCase()) {
      showToast?.('Master Owner permissions cannot be modified.', 'error');
      return;
    }
    const updated = !acc[key];
    const next = updateStaffAccount(acc.email, { [key]: updated });
    setAccounts(next);
    showToast?.(`Updated ${key} for ${acc.email} to ${updated ? 'ON' : 'OFF'}`);
  };

  const handleAddMember = (e) => {
    e.preventDefault();
    const clean = (newEmail || '').trim().toLowerCase();
    if (!clean || !clean.includes('@')) {
      showToast?.('Please enter a valid email address.', 'error');
      return;
    }
    const next = addStaffAccount({
      email: clean,
      name: (newName || '').trim() || clean.split('@')[0],
      role: newSuperAdmin ? 'Super Admin' : 'Staff',
      superAdmin: newSuperAdmin,
      deskAccess: newDeskAccess,
      coordinatorAccess: newCoordAccess,
    });
    setAccounts(next);
    setNewEmail('');
    setNewName('');
    setIsAddingStaff(false);
    showToast?.(`Granted access to ${clean}`);
  };

  const handleDeleteStaff = (acc) => {
    if (acc.email.toLowerCase() === MASTER_OWNER_EMAIL.toLowerCase()) {
      showToast?.('Master Owner account cannot be deleted.', 'error');
      return;
    }
    const next = deleteStaffAccount(acc.email);
    setAccounts(next);
    showToast?.(`Removed ${acc.email} from staff list.`);
  };

  // ── COORDINATOR HANDLERS ──
  const handleAddCoordinatorSubmit = (e) => {
    e.preventDefault();
    const cleanEmail = (coordForm.email || '').trim().toLowerCase();
    const cleanPromo = (coordForm.promoCode || '').trim().toUpperCase();

    if (!cleanEmail || !cleanEmail.includes('@')) {
      showToast?.('Please enter a valid Google email for the coordinator.', 'error');
      return;
    }
    if (!cleanPromo) {
      showToast?.('Please enter an assigned Promo Code (e.g. VIT001).', 'error');
      return;
    }

    const next = addCoordinator({
      email: cleanEmail,
      name: coordForm.name.trim() || cleanEmail.split('@')[0],
      college: coordForm.college.trim() || 'Campus Partner',
      shortCollege: coordForm.shortCollege.trim() || coordForm.college.trim() || 'Campus',
      promoCode: cleanPromo,
      phone: coordForm.phone.trim(),
      commissionRate: Number(coordForm.commissionRate) || 0.05,
    });

    setCoordinators(next);
    setCoordForm({
      name: '',
      email: '',
      college: '',
      shortCollege: '',
      promoCode: '',
      phone: '',
      commissionRate: 0.05,
    });
    setIsAddingCoord(false);
    showToast?.(`Added college coordinator ${coordForm.name || cleanEmail} (${cleanPromo})`);
  };

  const handleStartEditCoord = (c) => {
    setEditingCoordEmail(c.email.toLowerCase());
    setEditCoordForm({
      name: c.name || '',
      college: c.college || '',
      shortCollege: c.shortCollege || '',
      promoCode: c.promoCode || '',
      phone: c.phone || '',
      commissionRate: c.commissionRate || 0.05,
    });
  };

  const handleSaveEditCoord = (email) => {
    const promo = (editCoordForm.promoCode || '').trim().toUpperCase();
    const next = updateCoordinator(email, {
      name: editCoordForm.name?.trim(),
      college: editCoordForm.college?.trim(),
      shortCollege: editCoordForm.shortCollege?.trim(),
      promoCode: promo,
      promoCodes: promo ? [promo] : [],
      phone: editCoordForm.phone?.trim(),
      commissionRate: Number(editCoordForm.commissionRate) || 0.05,
    });
    setCoordinators(next);
    setEditingCoordEmail(null);
    showToast?.(`Updated coordinator details for ${email}`);
  };

  const handleToggleCoordActive = (c) => {
    const next = toggleCoordinatorActive(c.email);
    setCoordinators(next);
    const updated = next.find((item) => item.email.toLowerCase() === c.email.toLowerCase());
    const isNowActive = updated ? updated.active !== false : false;
    showToast?.(
      isNowActive
        ? `Coordinator access restored for ${c.name || c.email}`
        : `Coordinator access REVOKED for ${c.name || c.email}`,
      isNowActive ? 'ok' : 'error'
    );
  };

  const handleDeleteCoordinatorClick = (c) => {
    const next = deleteCoordinator(c.email);
    setCoordinators(next);
    showToast?.(`Removed coordinator ${c.name || c.email}`);
  };

  // ── VENDOR HANDLERS ──
  const handleAddVendorSubmit = (e) => {
    e.preventDefault();
    const cleanEmail = (vendorForm.email || '').trim().toLowerCase();
    if (!cleanEmail || !cleanEmail.includes('@')) {
      showToast?.('Please enter a valid Google email for the vendor.', 'error');
      return;
    }

    const next = addVendor({
      email: cleanEmail,
      name: vendorForm.name.trim() || cleanEmail.split('@')[0],
      company: vendorForm.company.trim() || 'Component Partner',
      phone: vendorForm.phone.trim(),
      location: vendorForm.location.trim() || 'Hub Location',
      isPrimary: Boolean(vendorForm.isPrimary),
      notes: vendorForm.notes.trim(),
    });

    setVendors(next);
    setVendorForm({
      name: '',
      email: '',
      company: '',
      phone: '',
      location: '',
      isPrimary: false,
      notes: '',
    });
    setIsAddingVendor(false);
    showToast?.(`Added vendor ${vendorForm.name || cleanEmail}${vendorForm.isPrimary ? ' (Set as Primary)' : ''}`);
  };

  const handleStartEditVendor = (v) => {
    setEditingVendorEmail(v.email.toLowerCase());
    setEditVendorForm({
      name: v.name || '',
      company: v.company || '',
      phone: v.phone || '',
      location: v.location || '',
      isPrimary: Boolean(v.isPrimary),
      notes: v.notes || '',
    });
  };

  const handleSaveEditVendor = (email) => {
    const next = updateVendor(email, {
      name: editVendorForm.name?.trim(),
      company: editVendorForm.company?.trim(),
      phone: editVendorForm.phone?.trim(),
      location: editVendorForm.location?.trim(),
      isPrimary: Boolean(editVendorForm.isPrimary),
      notes: editVendorForm.notes?.trim(),
    });
    setVendors(next);
    setEditingVendorEmail(null);
    showToast?.(`Updated vendor details for ${email}`);
  };

  const handleToggleVendorActive = (v) => {
    if (v.email.toLowerCase() === MASTER_OWNER_EMAIL.toLowerCase()) {
      showToast?.('Master Owner vendor account cannot be revoked.', 'error');
      return;
    }
    const next = toggleVendorActive(v.email);
    setVendors(next);
    const updated = next.find((item) => item.email.toLowerCase() === v.email.toLowerCase());
    const isNowActive = updated ? updated.active !== false : false;
    showToast?.(
      isNowActive
        ? `Vendor access restored for ${v.name || v.email}`
        : `Vendor access REVOKED for ${v.name || v.email}`,
      isNowActive ? 'ok' : 'error'
    );
  };

  const handleSetPrimaryVendorClick = (v) => {
    const next = setPrimaryVendor(v.email);
    setVendors(next);
    showToast?.(`⭐ ${v.name || v.company || v.email} designated as Primary Vendor for incoming orders!`);
  };

  const handleDeleteVendorClick = (v) => {
    if (v.email.toLowerCase() === MASTER_OWNER_EMAIL.toLowerCase()) {
      showToast?.('Master Owner vendor account cannot be deleted.', 'error');
      return;
    }
    const next = deleteVendor(v.email);
    setVendors(next);
    showToast?.(`Removed vendor ${v.name || v.email}`);
  };

  const userEmail = (user?.email || '').trim().toLowerCase();
  const isMasterOwner = userEmail === MASTER_OWNER_EMAIL.toLowerCase();

  if (!isMasterOwner) {
    return (
      <div className="desk-access-card" style={{ textAlign: 'center', padding: '2.5rem 1.5rem' }}>
        <ShieldAlert size={36} style={{ color: '#ef4444', margin: '0 auto 0.75rem' }} />
        <h3 style={{ margin: '0 0 0.5rem', color: '#0f172a' }}>Access Restricted</h3>
        <p style={{ margin: 0, color: '#64748b', fontSize: '0.85rem' }}>
          Staff Permissions &amp; Access Control is restricted exclusively to <strong>{MASTER_OWNER_EMAIL}</strong>.
        </p>
      </div>
    );
  }

  return (
    <div className="desk-access-card">
      <div className="desk-access-header">
        <div className="desk-access-title-wrap">
          <div className="desk-access-icon-badge">
            <Key size={18} />
          </div>
          <div>
            <h3 className="desk-access-title">Staff Permissions &amp; Access Control</h3>
            <p className="desk-access-sub">
              Manage categorized rights for Staff (Desk, Super Admin), College Coordinators, &amp; Dispatch Vendors in real time.
            </p>
          </div>
        </div>

        {/* Tab switchers: Staff vs College Coordinators vs Vendors */}
        <div style={{ display: 'flex', gap: '0.4rem', background: '#f1f5f9', padding: '3px', borderRadius: '10px', flexWrap: 'wrap' }}>
          <button
            type="button"
            onClick={() => setActiveTab('staff')}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              padding: '6px 14px',
              borderRadius: '8px',
              border: 'none',
              background: activeTab === 'staff' ? '#ffffff' : 'transparent',
              color: activeTab === 'staff' ? '#7c3aed' : '#64748b',
              fontWeight: 800,
              fontSize: '0.82rem',
              cursor: 'pointer',
              boxShadow: activeTab === 'staff' ? '0 2px 8px rgba(0,0,0,0.06)' : 'none',
              transition: 'all 0.15s ease',
            }}
          >
            <Users size={14} />
            <span>Staff &amp; Admins ({accounts.length})</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('coordinators')}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              padding: '6px 14px',
              borderRadius: '8px',
              border: 'none',
              background: activeTab === 'coordinators' ? '#ffffff' : 'transparent',
              color: activeTab === 'coordinators' ? '#059669' : '#64748b',
              fontWeight: 800,
              fontSize: '0.82rem',
              cursor: 'pointer',
              boxShadow: activeTab === 'coordinators' ? '0 2px 8px rgba(0,0,0,0.06)' : 'none',
              transition: 'all 0.15s ease',
            }}
          >
            <GraduationCap size={15} />
            <span>College Coordinators ({coordinators.length})</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('vendors')}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              padding: '6px 14px',
              borderRadius: '8px',
              border: 'none',
              background: activeTab === 'vendors' ? '#ffffff' : 'transparent',
              color: activeTab === 'vendors' ? '#2563eb' : '#64748b',
              fontWeight: 800,
              fontSize: '0.82rem',
              cursor: 'pointer',
              boxShadow: activeTab === 'vendors' ? '0 2px 8px rgba(0,0,0,0.06)' : 'none',
              transition: 'all 0.15s ease',
            }}
          >
            <Store size={15} />
            <span>Vendors ({vendors.length})</span>
          </button>
        </div>
      </div>

      {/* ══════════════════════════════════════════════════════════════
          TAB 1: STAFF & ADMIN ACCESS
          ══════════════════════════════════════════════════════════════ */}
      {activeTab === 'staff' && (
        <>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', margin: '0 0 1rem' }}>
            <span style={{ fontSize: '0.85rem', color: '#64748b', fontWeight: 600 }}>
              Control Desk quotes, billing analysis, and super admin privileges.
            </span>
            <button
              type="button"
              className="desk-btn desk-btn-primary desk-btn-sm"
              onClick={() => setIsAddingStaff(!isAddingStaff)}
            >
              <UserPlus size={14} />
              <span>{isAddingStaff ? 'Close Form' : 'Add Staff Member'}</span>
            </button>
          </div>

          {/* Add Staff Form */}
          {isAddingStaff && (
            <form className="desk-access-form" onSubmit={handleAddMember}>
              <div className="desk-access-form-grid">
                <input
                  type="email"
                  className="desk-access-input"
                  placeholder="Google Email (e.g. name@gmail.com)"
                  value={newEmail}
                  onChange={(e) => setNewEmail(e.target.value)}
                  required
                />
                <input
                  type="text"
                  className="desk-access-input"
                  placeholder="Display Name (Optional)"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                />
              </div>

              <div className="desk-access-checkboxes">
                <label className="desk-perm-check">
                  <input
                    type="checkbox"
                    checked={newDeskAccess}
                    onChange={(e) => setNewDeskAccess(e.target.checked)}
                  />
                  <span>Desk Access (Vendor &amp; Bills)</span>
                </label>
                <label className="desk-perm-check">
                  <input
                    type="checkbox"
                    checked={newCoordAccess}
                    onChange={(e) => setNewCoordAccess(e.target.checked)}
                  />
                  <span>Coordinator Hub Access</span>
                </label>
                <label className="desk-perm-check">
                  <input
                    type="checkbox"
                    checked={newSuperAdmin}
                    onChange={(e) => setNewSuperAdmin(e.target.checked)}
                  />
                  <span>Super Admin Privileges</span>
                </label>
              </div>

              <div className="desk-access-form-actions">
                <button type="submit" className="desk-btn desk-btn-primary desk-btn-sm">
                  <Check size={14} /> Grant Access
                </button>
                <button
                  type="button"
                  className="desk-btn desk-btn-ghost desk-btn-sm"
                  onClick={() => setIsAddingStaff(false)}
                >
                  Cancel
                </button>
              </div>
            </form>
          )}

          {/* Staff Accounts List */}
          <div className="desk-access-list">
            {accounts
              .filter((a) => !BANNED_EMAILS.some((b) => b.toLowerCase() === (a.email || '').toLowerCase()))
              .map((acc) => {
              const isOwner = acc.email.toLowerCase() === MASTER_OWNER_EMAIL.toLowerCase();
              const isRevoked = !acc.active;

              return (
                <div
                  key={acc.email}
                  className={`desk-access-row ${isRevoked ? 'is-revoked' : ''} ${isOwner ? 'is-owner' : ''}`}
                >
                  <div className="desk-access-user-info">
                    <div className="desk-access-name-row">
                      <span className="desk-access-name">{acc.name || acc.email.split('@')[0]}</span>
                      {isOwner ? (
                        <span className="desk-pill-owner">Owner</span>
                      ) : isRevoked ? (
                        <span className="desk-pill-revoked">Access Revoked</span>
                      ) : acc.superAdmin ? (
                        <span className="desk-pill-super">Super Admin</span>
                      ) : (
                        <span className="desk-pill-staff">Staff</span>
                      )}
                    </div>
                    <div className="desk-access-email">{acc.email}</div>
                  </div>

                  {/* Categorized Permission Toggles */}
                  <div className="desk-access-perms-row">
                    <button
                      type="button"
                      className={`desk-perm-pill ${acc.deskAccess && acc.active ? 'is-active' : ''}`}
                      onClick={() => handleTogglePermission(acc, 'deskAccess')}
                      disabled={isOwner || isRevoked}
                      title="Toggle Desk (Vendor Quotes & Bills) Access"
                    >
                      Desk: {acc.deskAccess && acc.active ? 'ON' : 'OFF'}
                    </button>

                    <button
                      type="button"
                      className={`desk-perm-pill ${acc.coordinatorAccess && acc.active ? 'is-active' : ''}`}
                      onClick={() => handleTogglePermission(acc, 'coordinatorAccess')}
                      disabled={isOwner || isRevoked}
                      title="Toggle Coordinator Hub Access"
                    >
                      Hub: {acc.coordinatorAccess && acc.active ? 'ON' : 'OFF'}
                    </button>

                    <button
                      type="button"
                      className={`desk-perm-pill ${acc.superAdmin && acc.active ? 'is-active' : ''}`}
                      onClick={() => handleTogglePermission(acc, 'superAdmin')}
                      disabled={isOwner || isRevoked}
                      title="Toggle Super Admin Access"
                    >
                      Super Admin: {acc.superAdmin && acc.active ? 'ON' : 'OFF'}
                    </button>
                  </div>

                  {/* Master Revoke / Restore Switch & Delete */}
                  {!isOwner && (
                    <div className="desk-access-actions">
                      <button
                        type="button"
                        className={`desk-btn desk-btn-sm ${isRevoked ? 'desk-btn-primary' : 'desk-btn-ghost'}`}
                        onClick={() => handleToggleActive(acc)}
                        style={
                          isRevoked
                            ? { background: '#059669', borderColor: '#059669', color: '#fff' }
                            : { color: '#dc2626', borderColor: '#fca5a5' }
                        }
                        title={isRevoked ? 'Click to restore access' : 'Click to instantly revoke all rights'}
                      >
                        {isRevoked ? (
                          <>
                            <Unlock size={13} /> Restore Access
                          </>
                        ) : (
                          <>
                            <Lock size={13} /> Revoke Access
                          </>
                        )}
                      </button>

                      <button
                        type="button"
                        className="desk-btn desk-btn-ghost desk-btn-sm"
                        onClick={() => handleDeleteStaff(acc)}
                        title="Remove member"
                        style={{ color: '#64748b', padding: '0 8px' }}
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </>
      )}

      {/* ══════════════════════════════════════════════════════════════
          TAB 2: COLLEGE COORDINATORS MANAGEMENT
          ══════════════════════════════════════════════════════════════ */}
      {activeTab === 'coordinators' && (
        <>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', margin: '0 0 1rem' }}>
            <span style={{ fontSize: '0.85rem', color: '#64748b', fontWeight: 600 }}>
              Add, remove, change details (college, promo code, 5% commission, phone), or revoke coordinator rights.
            </span>
            <button
              type="button"
              className="desk-btn desk-btn-primary desk-btn-sm"
              onClick={() => setIsAddingCoord(!isAddingCoord)}
              style={{ background: '#059669', borderColor: '#059669' }}
            >
              <PlusCircle size={14} />
              <span>{isAddingCoord ? 'Close Form' : 'Add Coordinator'}</span>
            </button>
          </div>

          {/* Add College Coordinator Form */}
          {isAddingCoord && (
            <form className="desk-access-form" onSubmit={handleAddCoordinatorSubmit} style={{ borderLeft: '3px solid #059669' }}>
              <div style={{ fontWeight: 800, fontSize: '0.9rem', marginBottom: '0.75rem', color: '#0f172a' }}>
                Register New College Coordinator
              </div>
              <div className="desk-access-form-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 700, color: '#475569', marginBottom: '3px' }}>
                    Coordinator Name *
                  </label>
                  <input
                    type="text"
                    className="desk-access-input"
                    placeholder="e.g. Jagadheshvar"
                    value={coordForm.name}
                    onChange={(e) => setCoordForm({ ...coordForm, name: e.target.value })}
                    required
                  />
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 700, color: '#475569', marginBottom: '3px' }}>
                    Google Email *
                  </label>
                  <input
                    type="email"
                    className="desk-access-input"
                    placeholder="e.g. frolicky2411@gmail.com"
                    value={coordForm.email}
                    onChange={(e) => setCoordForm({ ...coordForm, email: e.target.value })}
                    required
                  />
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 700, color: '#475569', marginBottom: '3px' }}>
                    Full College Name *
                  </label>
                  <input
                    type="text"
                    className="desk-access-input"
                    placeholder="e.g. VIT Chennai Campus"
                    value={coordForm.college}
                    onChange={(e) => setCoordForm({ ...coordForm, college: e.target.value })}
                    required
                  />
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 700, color: '#475569', marginBottom: '3px' }}>
                    Short Campus Tag
                  </label>
                  <input
                    type="text"
                    className="desk-access-input"
                    placeholder="e.g. VIT Chennai"
                    value={coordForm.shortCollege}
                    onChange={(e) => setCoordForm({ ...coordForm, shortCollege: e.target.value })}
                  />
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 700, color: '#475569', marginBottom: '3px' }}>
                    Promo Code * (Student Discount &amp; Tracking)
                  </label>
                  <input
                    type="text"
                    className="desk-access-input"
                    placeholder="e.g. VIT001"
                    value={coordForm.promoCode}
                    onChange={(e) => setCoordForm({ ...coordForm, promoCode: e.target.value })}
                    required
                  />
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 700, color: '#475569', marginBottom: '3px' }}>
                    Phone / WhatsApp
                  </label>
                  <input
                    type="text"
                    className="desk-access-input"
                    placeholder="e.g. +91 733 903 0668"
                    value={coordForm.phone}
                    onChange={(e) => setCoordForm({ ...coordForm, phone: e.target.value })}
                  />
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 700, color: '#475569', marginBottom: '3px' }}>
                    Commission Rate (default 0.05 = 5%)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    max="1"
                    className="desk-access-input"
                    value={coordForm.commissionRate}
                    onChange={(e) => setCoordForm({ ...coordForm, commissionRate: e.target.value })}
                  />
                </div>
              </div>

              <div className="desk-access-form-actions" style={{ marginTop: '0.85rem' }}>
                <button type="submit" className="desk-btn desk-btn-primary desk-btn-sm" style={{ background: '#059669', borderColor: '#059669' }}>
                  <Check size={14} /> Add Coordinator
                </button>
                <button
                  type="button"
                  className="desk-btn desk-btn-ghost desk-btn-sm"
                  onClick={() => setIsAddingCoord(false)}
                >
                  Cancel
                </button>
              </div>
            </form>
          )}

          {/* College Coordinators List */}
          <div className="desk-access-list">
            {coordinators
              .filter((c) => !BANNED_EMAILS.some((b) => b.toLowerCase() === (c.email || '').toLowerCase()))
              .map((c) => {
              const isEditing = editingCoordEmail === c.email.toLowerCase();
              const isRevoked = c.active === false;

              if (isEditing) {
                return (
                  <div key={c.email} className="desk-access-row" style={{ background: '#f0fdf4', borderColor: '#86efac', display: 'flex', flexDirection: 'column', gap: '10px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', width: '100%' }}>
                      <strong>Edit Coordinator: {c.email}</strong>
                      <button
                        type="button"
                        onClick={() => setEditingCoordEmail(null)}
                        style={{ border: 'none', background: 'transparent', cursor: 'pointer', color: '#64748b' }}
                      >
                        <X size={16} />
                      </button>
                    </div>

                    <div className="desk-access-form-grid" style={{ width: '100%', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))' }}>
                      <div>
                        <label style={{ fontSize: '0.7rem', color: '#475569', fontWeight: 700 }}>Name</label>
                        <input
                          type="text"
                          className="desk-access-input"
                          value={editCoordForm.name || ''}
                          onChange={(e) => setEditCoordForm({ ...editCoordForm, name: e.target.value })}
                        />
                      </div>
                      <div>
                        <label style={{ fontSize: '0.7rem', color: '#475569', fontWeight: 700 }}>College</label>
                        <input
                          type="text"
                          className="desk-access-input"
                          value={editCoordForm.college || ''}
                          onChange={(e) => setEditCoordForm({ ...editCoordForm, college: e.target.value })}
                        />
                      </div>
                      <div>
                        <label style={{ fontSize: '0.7rem', color: '#475569', fontWeight: 700 }}>Short Tag</label>
                        <input
                          type="text"
                          className="desk-access-input"
                          value={editCoordForm.shortCollege || ''}
                          onChange={(e) => setEditCoordForm({ ...editCoordForm, shortCollege: e.target.value })}
                        />
                      </div>
                      <div>
                        <label style={{ fontSize: '0.7rem', color: '#475569', fontWeight: 700 }}>Promo Code</label>
                        <input
                          type="text"
                          className="desk-access-input"
                          value={editCoordForm.promoCode || ''}
                          onChange={(e) => setEditCoordForm({ ...editCoordForm, promoCode: e.target.value })}
                        />
                      </div>
                      <div>
                        <label style={{ fontSize: '0.7rem', color: '#475569', fontWeight: 700 }}>Phone</label>
                        <input
                          type="text"
                          className="desk-access-input"
                          value={editCoordForm.phone || ''}
                          onChange={(e) => setEditCoordForm({ ...editCoordForm, phone: e.target.value })}
                        />
                      </div>
                      <div>
                        <label style={{ fontSize: '0.7rem', color: '#475569', fontWeight: 700 }}>Commission Rate</label>
                        <input
                          type="number"
                          step="0.01"
                          className="desk-access-input"
                          value={editCoordForm.commissionRate || 0.05}
                          onChange={(e) => setEditCoordForm({ ...editCoordForm, commissionRate: e.target.value })}
                        />
                      </div>
                    </div>

                    <div style={{ display: 'flex', gap: '8px', alignSelf: 'flex-start' }}>
                      <button
                        type="button"
                        className="desk-btn desk-btn-primary desk-btn-sm"
                        style={{ background: '#059669', borderColor: '#059669' }}
                        onClick={() => handleSaveEditCoord(c.email)}
                      >
                        <Save size={13} /> Save Changes
                      </button>
                      <button
                        type="button"
                        className="desk-btn desk-btn-ghost desk-btn-sm"
                        onClick={() => setEditingCoordEmail(null)}
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                );
              }

              return (
                <div
                  key={c.email}
                  className={`desk-access-row ${isRevoked ? 'is-revoked' : ''}`}
                  style={{ gap: '12px', alignItems: 'center' }}
                >
                  <div className="desk-access-user-info" style={{ flex: '1 1 240px' }}>
                    <div className="desk-access-name-row">
                      <span className="desk-access-name">{c.name || c.email}</span>
                      <span
                        style={{
                          fontSize: '0.7rem',
                          fontWeight: 800,
                          padding: '2px 8px',
                          borderRadius: 999,
                          background: isRevoked ? '#fee2e2' : '#dcfce7',
                          color: isRevoked ? '#dc2626' : '#15803d',
                          border: isRevoked ? '1px solid #fca5a5' : '1px solid #86efac',
                        }}
                      >
                        {isRevoked ? 'Access Revoked' : 'Active Coordinator'}
                      </span>
                    </div>

                    <div style={{ fontSize: '0.76rem', color: '#475569', marginTop: '2px', display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                        <Building size={12} style={{ color: '#64748b' }} /> {c.college || c.shortCollege}
                      </span>
                      <span>·</span>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: '3px', fontWeight: 700, color: '#7c3aed' }}>
                        <Tag size={12} /> {c.promoCode}
                      </span>
                      {c.phone && (
                        <>
                          <span>·</span>
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                            <Phone size={12} style={{ color: '#059669' }} /> {c.phone}
                          </span>
                        </>
                      )}
                      <span>·</span>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                        <Percent size={12} /> {Math.round((c.commissionRate || 0.05) * 100)}% Comm
                      </span>
                    </div>

                    <div className="desk-access-email" style={{ marginTop: '2px' }}>{c.email}</div>
                  </div>

                  {/* Actions: Edit, Revoke/Restore, Delete */}
                  <div className="desk-access-actions" style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <button
                      type="button"
                      className="desk-btn desk-btn-ghost desk-btn-sm"
                      onClick={() => handleStartEditCoord(c)}
                      title="Edit coordinator details"
                      style={{ color: '#475569', padding: '0 8px', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                    >
                      <Edit3 size={13} /> Edit
                    </button>

                    <button
                      type="button"
                      className={`desk-btn desk-btn-sm ${isRevoked ? 'desk-btn-primary' : 'desk-btn-ghost'}`}
                      onClick={() => handleToggleCoordActive(c)}
                      style={
                        isRevoked
                          ? { background: '#059669', borderColor: '#059669', color: '#fff' }
                          : { color: '#dc2626', borderColor: '#fca5a5' }
                      }
                      title={isRevoked ? 'Click to restore coordinator access' : 'Click to revoke coordinator access'}
                    >
                      {isRevoked ? (
                        <>
                          <Unlock size={13} /> Restore
                        </>
                      ) : (
                        <>
                          <Lock size={13} /> Revoke
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      className="desk-btn desk-btn-ghost desk-btn-sm"
                      onClick={() => handleDeleteCoordinatorClick(c)}
                      title="Delete coordinator"
                      style={{ color: '#94a3b8', padding: '0 8px' }}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}

      {/* ══════════════════════════════════════════════════════════════
          TAB 3: VENDOR MANAGEMENT & DISPATCH
          ══════════════════════════════════════════════════════════════ */}
      {activeTab === 'vendors' && (
        <>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', margin: '0 0 1rem', flexWrap: 'wrap', gap: '8px' }}>
            <span style={{ fontSize: '0.85rem', color: '#64748b', fontWeight: 600 }}>
              Manage suppliers, dispatch locations, contact details, and designate the Primary Vendor receiving customer orders.
            </span>
            <button
              type="button"
              className="desk-btn desk-btn-primary desk-btn-sm"
              onClick={() => setIsAddingVendor(!isAddingVendor)}
              style={{ background: '#2563eb', borderColor: '#2563eb' }}
            >
              <PlusCircle size={14} />
              <span>{isAddingVendor ? 'Close Form' : 'Register New Vendor'}</span>
            </button>
          </div>

          {/* Add Vendor Form */}
          {isAddingVendor && (
            <form className="desk-access-form" onSubmit={handleAddVendorSubmit} style={{ borderLeft: '3px solid #2563eb' }}>
              <div style={{ fontWeight: 800, fontSize: '0.9rem', marginBottom: '0.75rem', color: '#0f172a' }}>
                Register New Dispatch Vendor / Component Supplier
              </div>
              <div className="desk-access-form-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 700, color: '#475569', marginBottom: '3px' }}>
                    Contact Person Name *
                  </label>
                  <input
                    type="text"
                    className="desk-access-input"
                    placeholder="e.g. Manan Surana"
                    value={vendorForm.name}
                    onChange={(e) => setVendorForm({ ...vendorForm, name: e.target.value })}
                    required
                  />
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 700, color: '#475569', marginBottom: '3px' }}>
                    Google Email * (Portal Access)
                  </label>
                  <input
                    type="email"
                    className="desk-access-input"
                    placeholder="e.g. manansurana2503@gmail.com"
                    value={vendorForm.email}
                    onChange={(e) => setVendorForm({ ...vendorForm, email: e.target.value })}
                    required
                  />
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 700, color: '#475569', marginBottom: '3px' }}>
                    Store / Company Name
                  </label>
                  <input
                    type="text"
                    className="desk-access-input"
                    placeholder="e.g. Electronics Mart Chennai"
                    value={vendorForm.company}
                    onChange={(e) => setVendorForm({ ...vendorForm, company: e.target.value })}
                  />
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 700, color: '#475569', marginBottom: '3px' }}>
                    Phone / WhatsApp
                  </label>
                  <input
                    type="text"
                    className="desk-access-input"
                    placeholder="e.g. +91 98400 00000"
                    value={vendorForm.phone}
                    onChange={(e) => setVendorForm({ ...vendorForm, phone: e.target.value })}
                  />
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 700, color: '#475569', marginBottom: '3px' }}>
                    Dispatch Hub / Location
                  </label>
                  <input
                    type="text"
                    className="desk-access-input"
                    placeholder="e.g. Chennai Hub / Ritchie St"
                    value={vendorForm.location}
                    onChange={(e) => setVendorForm({ ...vendorForm, location: e.target.value })}
                  />
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 700, color: '#475569', marginBottom: '3px' }}>
                    Specialties / Dispatch Notes
                  </label>
                  <input
                    type="text"
                    className="desk-access-input"
                    placeholder="e.g. Microcontrollers, Sensors, Same-day"
                    value={vendorForm.notes}
                    onChange={(e) => setVendorForm({ ...vendorForm, notes: e.target.value })}
                  />
                </div>
              </div>

              <div style={{ marginTop: '0.75rem' }}>
                <label className="desk-perm-check" style={{ cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={vendorForm.isPrimary}
                    onChange={(e) => setVendorForm({ ...vendorForm, isPrimary: e.target.checked })}
                  />
                  <span style={{ fontWeight: 700, color: '#1e293b' }}>
                    Designate as Primary Vendor (automatically receives incoming customer orders)
                  </span>
                </label>
              </div>

              <div className="desk-access-form-actions" style={{ marginTop: '0.85rem' }}>
                <button type="submit" className="desk-btn desk-btn-primary desk-btn-sm" style={{ background: '#2563eb', borderColor: '#2563eb' }}>
                  <Check size={14} /> Register Vendor
                </button>
                <button
                  type="button"
                  className="desk-btn desk-btn-ghost desk-btn-sm"
                  onClick={() => setIsAddingVendor(false)}
                >
                  Cancel
                </button>
              </div>
            </form>
          )}

          {/* Vendors List */}
          <div className="desk-access-list">
            {vendors
              .filter((v) => !BANNED_EMAILS.some((b) => b.toLowerCase() === (v.email || '').toLowerCase()))
              .map((v) => {
              const isEditing = editingVendorEmail === v.email.toLowerCase();
              const isRevoked = v.active === false;
              const isPrimary = Boolean(v.isPrimary);
              const isMasterOwner = v.email.toLowerCase() === MASTER_OWNER_EMAIL.toLowerCase();

              if (isEditing) {
                return (
                  <div key={v.email} className="desk-access-row" style={{ background: '#eff6ff', borderColor: '#93c5fd', display: 'flex', flexDirection: 'column', gap: '10px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', width: '100%' }}>
                      <strong>Edit Vendor: {v.email}</strong>
                      <button
                        type="button"
                        onClick={() => setEditingVendorEmail(null)}
                        style={{ border: 'none', background: 'transparent', cursor: 'pointer', color: '#64748b' }}
                      >
                        <X size={16} />
                      </button>
                    </div>

                    <div className="desk-access-form-grid" style={{ width: '100%', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))' }}>
                      <div>
                        <label style={{ fontSize: '0.7rem', color: '#475569', fontWeight: 700 }}>Contact Name</label>
                        <input
                          type="text"
                          className="desk-access-input"
                          value={editVendorForm.name || ''}
                          onChange={(e) => setEditVendorForm({ ...editVendorForm, name: e.target.value })}
                        />
                      </div>
                      <div>
                        <label style={{ fontSize: '0.7rem', color: '#475569', fontWeight: 700 }}>Company / Firm</label>
                        <input
                          type="text"
                          className="desk-access-input"
                          value={editVendorForm.company || ''}
                          onChange={(e) => setEditVendorForm({ ...editVendorForm, company: e.target.value })}
                        />
                      </div>
                      <div>
                        <label style={{ fontSize: '0.7rem', color: '#475569', fontWeight: 700 }}>Phone / WhatsApp</label>
                        <input
                          type="text"
                          className="desk-access-input"
                          value={editVendorForm.phone || ''}
                          onChange={(e) => setEditVendorForm({ ...editVendorForm, phone: e.target.value })}
                        />
                      </div>
                      <div>
                        <label style={{ fontSize: '0.7rem', color: '#475569', fontWeight: 700 }}>Dispatch Hub / Location</label>
                        <input
                          type="text"
                          className="desk-access-input"
                          value={editVendorForm.location || ''}
                          onChange={(e) => setEditVendorForm({ ...editVendorForm, location: e.target.value })}
                        />
                      </div>
                      <div style={{ gridColumn: '1 / -1' }}>
                        <label style={{ fontSize: '0.7rem', color: '#475569', fontWeight: 700 }}>Notes / Specialties</label>
                        <input
                          type="text"
                          className="desk-access-input"
                          value={editVendorForm.notes || ''}
                          onChange={(e) => setEditVendorForm({ ...editVendorForm, notes: e.target.value })}
                        />
                      </div>
                    </div>

                    <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                      <label className="desk-perm-check" style={{ cursor: 'pointer', margin: 0 }}>
                        <input
                          type="checkbox"
                          checked={Boolean(editVendorForm.isPrimary)}
                          onChange={(e) => setEditVendorForm({ ...editVendorForm, isPrimary: e.target.checked })}
                        />
                        <span style={{ fontSize: '0.78rem', fontWeight: 700, color: '#1e293b' }}>
                          Primary Vendor
                        </span>
                      </label>
                      <button
                        type="button"
                        className="desk-btn desk-btn-primary desk-btn-sm"
                        style={{ background: '#2563eb', borderColor: '#2563eb', marginLeft: 'auto' }}
                        onClick={() => handleSaveEditVendor(v.email)}
                      >
                        <Save size={13} /> Save Changes
                      </button>
                      <button
                        type="button"
                        className="desk-btn desk-btn-ghost desk-btn-sm"
                        onClick={() => setEditingVendorEmail(null)}
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                );
              }

              return (
                <div
                  key={v.email}
                  className={`desk-access-row ${isRevoked ? 'is-revoked' : ''}`}
                  style={{
                    gap: '12px',
                    alignItems: 'center',
                    borderLeft: isPrimary ? '4px solid #f59e0b' : undefined,
                    background: isPrimary ? '#fffbeb' : undefined,
                  }}
                >
                  <div className="desk-access-user-info" style={{ flex: '1 1 240px' }}>
                    <div className="desk-access-name-row" style={{ flexWrap: 'wrap', gap: '6px' }}>
                      <span className="desk-access-name">{v.name || v.email}</span>
                      {v.company && (
                        <span style={{ fontSize: '0.78rem', color: '#64748b', fontWeight: 600 }}>
                          ({v.company})
                        </span>
                      )}

                      {/* Primary Badge */}
                      {isPrimary && (
                        <span
                          style={{
                            fontSize: '0.7rem',
                            fontWeight: 800,
                            padding: '2px 8px',
                            borderRadius: 999,
                            background: '#fef3c7',
                            color: '#b45309',
                            border: '1px solid #fcd34d',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '4px',
                          }}
                        >
                          <Star size={11} fill="#b45309" /> Primary Dispatch
                        </span>
                      )}

                      {/* Status Badge */}
                      <span
                        style={{
                          fontSize: '0.7rem',
                          fontWeight: 800,
                          padding: '2px 8px',
                          borderRadius: 999,
                          background: isRevoked ? '#fee2e2' : '#dcfce7',
                          color: isRevoked ? '#dc2626' : '#15803d',
                          border: isRevoked ? '1px solid #fca5a5' : '1px solid #86efac',
                        }}
                      >
                        {isRevoked ? 'Access Revoked' : 'Active Supplier'}
                      </span>
                    </div>

                    <div style={{ fontSize: '0.76rem', color: '#475569', marginTop: '3px', display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: '3px', color: '#1e293b', fontWeight: 600 }}>
                        <Mail size={12} style={{ color: '#2563eb' }} /> {v.email}
                      </span>
                      {v.phone && (
                        <>
                          <span>·</span>
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                            <Phone size={12} style={{ color: '#059669' }} /> {v.phone}
                          </span>
                        </>
                      )}
                      {v.location && (
                        <>
                          <span>·</span>
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                            <MapPin size={12} style={{ color: '#ea580c' }} /> {v.location}
                          </span>
                        </>
                      )}
                      {v.notes && (
                        <>
                          <span>·</span>
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '3px', color: '#64748b' }}>
                            <FileText size={12} /> {v.notes}
                          </span>
                        </>
                      )}
                    </div>
                  </div>

                  {/* Actions: Make Primary, Edit, Revoke/Restore, Delete */}
                  <div className="desk-access-actions" style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: '6px' }}>
                    {!isPrimary && !isRevoked && (
                      <button
                        type="button"
                        className="desk-btn desk-btn-sm"
                        onClick={() => handleSetPrimaryVendorClick(v)}
                        style={{
                          background: '#fff',
                          borderColor: '#fcd34d',
                          color: '#b45309',
                          fontWeight: 700,
                          fontSize: '0.76rem',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '4px',
                        }}
                        title="Designate as primary vendor receiving incoming orders"
                      >
                        <Star size={12} /> Make Primary
                      </button>
                    )}

                    <button
                      type="button"
                      className="desk-btn desk-btn-ghost desk-btn-sm"
                      onClick={() => handleStartEditVendor(v)}
                      title="Edit vendor details"
                      style={{ color: '#475569', padding: '0 8px', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                    >
                      <Edit3 size={13} /> Edit
                    </button>

                    {!isMasterOwner && (
                      <button
                        type="button"
                        className={`desk-btn desk-btn-sm ${isRevoked ? 'desk-btn-primary' : 'desk-btn-ghost'}`}
                        onClick={() => handleToggleVendorActive(v)}
                        style={
                          isRevoked
                            ? { background: '#059669', borderColor: '#059669', color: '#fff' }
                            : { color: '#dc2626', borderColor: '#fca5a5' }
                        }
                        title={isRevoked ? 'Click to restore vendor access' : 'Click to revoke vendor access'}
                      >
                        {isRevoked ? (
                          <>
                            <Unlock size={13} /> Restore
                          </>
                        ) : (
                          <>
                            <Lock size={13} /> Revoke
                          </>
                        )}
                      </button>
                    )}

                    {!isMasterOwner && (
                      <button
                        type="button"
                        className="desk-btn desk-btn-ghost desk-btn-sm"
                        onClick={() => handleDeleteVendorClick(v)}
                        title="Delete vendor"
                        style={{ color: '#94a3b8', padding: '0 8px' }}
                      >
                        <Trash2 size={13} />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
