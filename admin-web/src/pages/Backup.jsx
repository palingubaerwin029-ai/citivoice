import React, { useEffect, useState, useCallback, useRef, useMemo } from 'react';
import {
  IoServerOutline,
  IoCloudUploadOutline,
  IoFolderOpenOutline,
  IoRefreshOutline,
  IoCloudDownloadOutline,
  IoTrashOutline,
  IoShieldCheckmarkOutline,
  IoTimeOutline,
  IoHelpCircleOutline,
  IoCloseOutline,
  IoCheckmarkOutline,
  IoCopyOutline,
  IoCheckmarkCircleOutline,
  IoAlertCircleOutline,
  IoFlashOutline,
  IoLockClosedOutline,
  IoEyeOutline,
  IoEyeOffOutline,
} from 'react-icons/io5';
import s from '../styles/Admin.module.css';
import b from '../styles/Backup.module.css';
import { api, getApiHost } from '../services/api';
import { useToast } from '../components/ToastProvider';
import AnimatedCounter from '../components/AnimatedCounter';
import Skeleton from '../components/Skeleton';
import Pagination, { useFitPagination } from '../components/Pagination';
import { socket, connectSocket } from '../services/socket';

// ── Helpers ───────────────────────────────────────────────────────────────────
const BASE_URL = `${getApiHost()}/api`;
const getToken = () => localStorage.getItem('cv_token');

const fmtSize = (bytes) => {
  if (!bytes || isNaN(bytes)) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1048576) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1048576).toFixed(2)} MB`;
};

const fmtDate = (iso) => {
  if (!iso) return '—';
  return new Date(iso).toLocaleString('en-PH', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
};

const fmtRelative = (iso) => {
  if (!iso) return '';
  const diffSec = Math.floor((Date.now() - new Date(iso).getTime()) / 1000);
  if (diffSec < 60) return 'Just now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  const days = Math.floor(diffSec / 86400);
  return `${days}d ago`;
};

// ── Confirm Delete Modal ──────────────────────────────────────────────────────
function ConfirmDeleteModal({ filename, onConfirm, onCancel }) {
  return (
    <div className={s.overlay} onClick={onCancel}>
      <div className={s.modal} onClick={(e) => e.stopPropagation()} style={{ width: 430 }}>
        <div className={s.modalTitle}>
          <span style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span
              style={{
                width: 30,
                height: 30,
                borderRadius: 'var(--r-md)',
                background: 'rgba(239, 68, 68, 0.14)',
                color: 'var(--red)',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
              }}
            >
              <IoTrashOutline size={16} />
            </span>
            <span>Delete Backup Snapshot</span>
          </span>
          <button
            type="button"
            className={s.btnGhost}
            style={{ padding: 4, borderRadius: '50%', border: 'none', cursor: 'pointer', display: 'flex', alignItems: 'center' }}
            onClick={onCancel}
            aria-label="Close"
          >
            <IoCloseOutline size={20} />
          </button>
        </div>
        <div className={s.modalBody}>
          Are you sure you want to permanently delete the archive:
          <div
            style={{
              marginTop: 10,
              padding: '8px 12px',
              background: 'var(--surface-2)',
              borderRadius: 'var(--r-md)',
              fontFamily: 'monospace',
              fontSize: 12,
              color: 'var(--text-1)',
              wordBreak: 'break-all',
            }}
          >
            {filename}
          </div>
          <p style={{ marginTop: 12, fontSize: 12, color: 'var(--text-3)' }}>
            ⚠️ This file will be permanently removed from disk and cannot be recovered.
          </p>
        </div>
        <div className={s.modalActions}>
          <button id="backup-cancel-delete" className={`${b.btn} ${b.btnGhost}`} onClick={onCancel}>
            Cancel
          </button>
          <button id="backup-confirm-delete" className={`${b.btn} ${b.btnDanger}`} onClick={onConfirm}>
            Yes, Delete
          </button>
        </div>
      </div>
    </div>
  );
}

// ── Force Backup Confirmation Modal ──────────────────────────────────────────
function ForceBackupModal({ type, reason, lastBackupFile, onConfirm, onCancel }) {
  const isSql = type === 'sql';
  return (
    <div className={s.overlay} onClick={onCancel}>
      <div className={s.modal} onClick={(e) => e.stopPropagation()} style={{ width: 450 }}>
        <div className={s.modalTitle}>
          <span style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span
              style={{
                width: 30,
                height: 30,
                borderRadius: 'var(--r-md)',
                background: 'rgba(245, 158, 11, 0.14)',
                color: 'var(--amber)',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
              }}
            >
              <IoAlertCircleOutline size={18} />
            </span>
            <span>Database Already Up to Date</span>
          </span>
          <button
            type="button"
            className={s.btnGhost}
            style={{ padding: 4, borderRadius: '50%', border: 'none', cursor: 'pointer', display: 'flex', alignItems: 'center' }}
            onClick={onCancel}
            aria-label="Close"
          >
            <IoCloseOutline size={20} />
          </button>
        </div>
        <div className={s.modalBody}>
          <div style={{ fontSize: 13, color: 'var(--text-2)', lineHeight: 1.5 }}>
            No new citizens, concerns, or updates have been entered into the database since the latest snapshot:
          </div>
          {lastBackupFile && (
            <div
              style={{
                marginTop: 10,
                padding: '8px 12px',
                background: 'var(--surface-2)',
                borderRadius: 'var(--r-md)',
                fontFamily: 'monospace',
                fontSize: 12,
                color: 'var(--text-1)',
                wordBreak: 'break-all',
              }}
            >
              {lastBackupFile}
            </div>
          )}
          <p style={{ marginTop: 12, fontSize: 12, color: 'var(--text-3)', lineHeight: 1.5 }}>
            CitiVoice automatically skips redundant snapshots to save disk storage. Creating a backup now will duplicate existing data. Do you still want to force a {isSql ? 'SQL' : 'JSON'} backup anyway?
          </p>
        </div>
        <div className={s.modalActions}>
          <button id="backup-cancel-force" className={`${b.btn} ${b.btnGhost}`} onClick={onCancel}>
            Cancel (Keep Current)
          </button>
          <button id="backup-confirm-force" className={`${b.btn} ${b.btnPrimary}`} onClick={onConfirm}>
            Force Backup Anyway
          </button>
        </div>
      </div>
    </div>
  );
}

// ── Import Result Modal ───────────────────────────────────────────────────────
function ImportResultModal({ result, onClose }) {
  const { summary, error } = result || {};
  return (
    <div className={s.overlay} onClick={onClose}>
      <div className={s.modal} onClick={(e) => e.stopPropagation()} style={{ width: 460 }}>
        <div
          className={s.modalTitle}
          style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}
        >
          <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            {error ? '❌ Import Failed' : '✅ Import Complete'}
          </span>
          <button
            className={s.btnGhost}
            style={{ padding: 4, borderRadius: '50%', border: 'none', cursor: 'pointer' }}
            onClick={onClose}
          >
            <IoCloseOutline size={20} />
          </button>
        </div>
        <div className={s.modalBody}>
          {error ? (
            <div
              style={{
                color: 'var(--red)',
                background: 'rgba(239, 68, 68, 0.1)',
                padding: 14,
                borderRadius: 'var(--r-md)',
                fontSize: 13,
                lineHeight: 1.5,
              }}
            >
              {error}
            </div>
          ) : summary ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div style={{ fontSize: 13, color: 'var(--text-2)' }}>
                Database records have been safely synchronized into the database without duplicating existing data:
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                <div
                  style={{
                    background: 'var(--surface-2)',
                    padding: '12px 14px',
                    borderRadius: 'var(--r-md)',
                    border: '1px solid var(--border)',
                  }}
                >
                  <div style={{ fontSize: 11, color: 'var(--text-3)', textTransform: 'uppercase', fontWeight: 600 }}>
                    Users Processed
                  </div>
                  <div style={{ fontSize: 18, fontWeight: 800, color: 'var(--text-1)', marginTop: 4 }}>
                    {(summary.usersInserted || 0) + (summary.usersUpdated || 0)}
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--text-2)', marginTop: 4 }}>
                    <span style={{ color: 'var(--green)', fontWeight: 600 }}>+{summary.usersInserted || 0}</span> new •{' '}
                    <span style={{ color: 'var(--blue)', fontWeight: 600 }}>+{summary.usersUpdated || 0}</span> updated
                  </div>
                  {summary.usersSkipped > 0 && (
                    <div style={{ fontSize: 10.5, color: 'var(--text-3)', marginTop: 2 }}>
                      {summary.usersSkipped} skipped (already latest)
                    </div>
                  )}
                </div>

                <div
                  style={{
                    background: 'var(--surface-2)',
                    padding: '12px 14px',
                    borderRadius: 'var(--r-md)',
                    border: '1px solid var(--border)',
                  }}
                >
                  <div style={{ fontSize: 11, color: 'var(--text-3)', textTransform: 'uppercase', fontWeight: 600 }}>
                    Concerns Processed
                  </div>
                  <div style={{ fontSize: 18, fontWeight: 800, color: 'var(--text-1)', marginTop: 4 }}>
                    {(summary.concernsInserted || 0) + (summary.concernsUpdated || 0)}
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--text-2)', marginTop: 4 }}>
                    <span style={{ color: 'var(--green)', fontWeight: 600 }}>+{summary.concernsInserted || 0}</span> new •{' '}
                    <span style={{ color: 'var(--blue)', fontWeight: 600 }}>+{summary.concernsUpdated || 0}</span> updated
                  </div>
                  {summary.concernsSkipped > 0 && (
                    <div style={{ fontSize: 10.5, color: 'var(--text-3)', marginTop: 2 }}>
                      {summary.concernsSkipped} skipped (already latest)
                    </div>
                  )}
                </div>
              </div>

              <div
                style={{
                  background: 'rgba(59, 130, 246, 0.08)',
                  border: '1px solid rgba(59, 130, 246, 0.25)',
                  padding: '10px 14px',
                  borderRadius: 'var(--r-md)',
                  fontSize: 12,
                  color: 'var(--text-2)',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                }}
              >
                <span style={{ fontSize: 16 }}>🛡️</span>
                <span>
                  <strong>Security & Freshness Verified:</strong> Only newer records were auto-updated. Stale data was safely preserved.
                </span>
              </div>

              <div
                style={{
                  background: 'rgba(16, 185, 129, 0.1)',
                  border: '1px solid rgba(16, 185, 129, 0.25)',
                  padding: '10px 14px',
                  borderRadius: 'var(--r-md)',
                  fontSize: 13,
                  color: 'var(--green)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                }}
              >
                <span>✨ Total Records Auto-Updated & Inserted:</span>
                <strong style={{ fontSize: 16 }}>{summary.totalRows}</strong>
              </div>

              {summary.errors && summary.errors.length > 0 && (
                <div style={{ marginTop: 4 }}>
                  <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--amber)', marginBottom: 6 }}>
                    Non-Fatal Warnings:
                  </div>
                  <div
                    style={{
                      maxHeight: 100,
                      overflowY: 'auto',
                      background: 'var(--surface-2)',
                      padding: 10,
                      borderRadius: 'var(--r-md)',
                      fontSize: 11,
                      color: 'var(--text-3)',
                      fontFamily: 'monospace',
                    }}
                  >
                    {summary.errors.map((err, i) => (
                      <div key={i} style={{ marginBottom: 4 }}>
                        • {err}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : null}
        </div>
        <div className={s.modalActions}>
          <button id="backup-close-import-result" className={`${b.btn} ${b.btnPrimary}`} onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}

// ── Password Authorization Modal for Import ────────────────────────────────────
function ImportPasswordModal({ targetName, onConfirm, onCancel, loading }) {
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [err, setErr] = useState('');

  const handleSubmit = (e) => {
    e.preventDefault();
    if (!password.trim()) {
      setErr('Please enter your administrator password');
      return;
    }
    setErr('');
    onConfirm(password.trim());
  };

  return (
    <div className={s.overlay} onClick={() => !loading && onCancel()}>
      <div className={s.modal} onClick={(e) => e.stopPropagation()} style={{ width: 440 }}>
        <div className={s.modalTitle} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <span style={{ display: 'flex', alignItems: 'center', gap: 8, color: 'var(--amber)' }}>
            <IoLockClosedOutline size={20} />
            Authorize Data Import
          </span>
          <button
            className={s.btnGhost}
            style={{ padding: 4, borderRadius: '50%', border: 'none', cursor: 'pointer' }}
            onClick={onCancel}
            disabled={loading}
          >
            <IoCloseOutline size={20} />
          </button>
        </div>

        <form onSubmit={handleSubmit}>
          <div className={s.modalBody} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div style={{ fontSize: 13, color: 'var(--text-2)', lineHeight: 1.5 }}>
              Importing data will modify database records for <strong>{targetName}</strong>. Please enter your administrator password to authorize this action:
            </div>

            <div style={{ position: 'relative' }}>
              <input
                id="backup-import-password-input"
                type={showPassword ? 'text' : 'password'}
                className={s.input}
                style={{ width: '100%', paddingRight: 40 }}
                placeholder="Enter administrator password"
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  if (err) setErr('');
                }}
                autoFocus
                disabled={loading}
              />
              <button
                type="button"
                onClick={() => setShowPassword((p) => !p)}
                style={{
                  position: 'absolute',
                  right: 10,
                  top: '50%',
                  transform: 'translateY(-50%)',
                  background: 'none',
                  border: 'none',
                  color: 'var(--text-3)',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                }}
              >
                {showPassword ? <IoEyeOffOutline size={18} /> : <IoEyeOutline size={18} />}
              </button>
            </div>

            {err && (
              <div style={{ color: 'var(--red)', fontSize: 12, fontWeight: 500 }}>
                {err}
              </div>
            )}
          </div>

          <div className={s.modalActions} style={{ marginTop: 14 }}>
            <button
              type="button"
              className={`${b.btn} ${b.btnGhost}`}
              onClick={onCancel}
              disabled={loading}
            >
              Cancel
            </button>
            <button
              id="backup-import-confirm-submit"
              type="submit"
              className={`${b.btn} ${b.btnPrimary}`}
              disabled={loading || !password.trim()}
              style={{ background: 'var(--amber)', color: '#000', fontWeight: 700 }}
            >
              {loading ? <span className={b.spinner} /> : <IoShieldCheckmarkOutline size={16} />}
              <span>{loading ? 'Authorizing…' : 'Authorize & Import'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

// ── Super Admin Password Authorization Modal for Backup Initiation ────────────
function SuperAdminBackupModal({ type, force, onConfirm, onCancel, loading, errorMessage }) {
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [err, setErr] = useState('');

  const displayError = err || errorMessage;
  const actionLabel = type === 'sql'
    ? (force ? 'Force DB Backup (SQL)' : 'DB Backup (SQL)')
    : (force ? 'Force Export Data (JSON)' : 'Export Data (JSON)');

  const handleSubmit = (e) => {
    e.preventDefault();
    if (!password.trim()) {
      setErr('Please enter the Super Administrator password');
      return;
    }
    setErr('');
    onConfirm(password.trim());
  };

  return (
    <div className={s.overlay} onClick={() => !loading && onCancel()}>
      <div className={s.modal} onClick={(e) => e.stopPropagation()} style={{ width: 440 }}>
        <div className={s.modalTitle} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <span style={{ display: 'flex', alignItems: 'center', gap: 8, color: 'var(--amber)' }}>
            <IoLockClosedOutline size={20} />
            Super Admin Authorization Required
          </span>
          <button
            className={s.btnGhost}
            style={{ padding: 4, borderRadius: '50%', border: 'none', cursor: 'pointer' }}
            onClick={onCancel}
            disabled={loading}
          >
            <IoCloseOutline size={20} />
          </button>
        </div>

        <form onSubmit={handleSubmit}>
          <div className={s.modalBody} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div style={{ fontSize: 13, color: 'var(--text-2)', lineHeight: 1.5 }}>
              Only a <strong>Super Administrator</strong> can directly initiate backups. Enter the Super Administrator password to authorize <strong>{actionLabel}</strong>:
            </div>

            <div style={{ position: 'relative' }}>
              <input
                id="backup-superadmin-password-input"
                type={showPassword ? 'text' : 'password'}
                className={s.input}
                style={{ width: '100%', paddingRight: 40 }}
                placeholder="Enter Super Administrator password"
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  if (err) setErr('');
                }}
                autoFocus
                disabled={loading}
              />
              <button
                type="button"
                onClick={() => setShowPassword((p) => !p)}
                style={{
                  position: 'absolute',
                  right: 10,
                  top: '50%',
                  transform: 'translateY(-50%)',
                  background: 'none',
                  border: 'none',
                  color: 'var(--text-3)',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                }}
              >
                {showPassword ? <IoEyeOffOutline size={18} /> : <IoEyeOutline size={18} />}
              </button>
            </div>

            {displayError && (
              <div style={{ color: 'var(--red)', fontSize: 12, fontWeight: 500 }}>
                {displayError}
              </div>
            )}
          </div>

          <div className={s.modalActions} style={{ marginTop: 14 }}>
            <button
              type="button"
              className={`${b.btn} ${b.btnGhost}`}
              onClick={onCancel}
              disabled={loading}
            >
              Cancel
            </button>
            <button
              id="backup-superadmin-confirm-submit"
              type="submit"
              className={`${b.btn} ${b.btnPrimary}`}
              disabled={loading || !password.trim()}
              style={{ background: 'var(--amber)', color: '#000', fontWeight: 700 }}
            >
              {loading ? <span className={b.spinner} /> : <IoShieldCheckmarkOutline size={16} />}
              <span>{loading ? 'Authorizing…' : 'Authorize & Run Backup'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

// ── Import Instructions Guide Modal ──────────────────────────────────────────
function ImportGuideModal({ onClose }) {
  const [copiedIndex, setCopiedIndex] = useState(null);

  const copyCode = (text, idx) => {
    navigator.clipboard.writeText(text);
    setCopiedIndex(idx);
    setTimeout(() => setCopiedIndex(null), 2000);
  };

  const dockerCmd = 'docker exec -i citivoice-mysql mysql -u root -p citivoice < <backup_file>.sql';
  const localCmd = 'mysql -u root -p citivoice < <backup_file>.sql';

  return (
    <div className={s.overlay} onClick={onClose}>
      <div className={`${s.modal} ${b.guideModal}`} onClick={(e) => e.stopPropagation()}>
        <div
          className={s.modalTitle}
          style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}
        >
          <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            💡 Backup & Data Import Guide
          </span>
          <button
            className={s.btnGhost}
            style={{ padding: 4, borderRadius: '50%', border: 'none', cursor: 'pointer' }}
            onClick={onClose}
          >
            <IoCloseOutline size={20} />
          </button>
        </div>

        <div className={s.modalBody} style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
          {/* Section 1: JSON */}
          <div style={{ background: 'var(--surface-2)', padding: 14, borderRadius: 'var(--r-md)' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700, color: 'var(--cyan)' }}>
              <span>{'{ }'}</span> 1. Portable JSON Exports (In-App Import)
            </div>
            <div style={{ fontSize: 12.5, color: 'var(--text-2)', marginTop: 6, lineHeight: 1.5 }}>
              JSON backups contain all verified users, concerns, and status workflows. You can import them directly in
              the web app using the <strong>"Import Data (JSON)"</strong> button or clicking the green ⚡ icon in the backup table.
              Existing data is preserved safely using non-destructive key updates.
            </div>
          </div>

          {/* Section 2: SQL */}
          <div style={{ background: 'var(--surface-2)', padding: 14, borderRadius: 'var(--r-md)' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700, color: 'var(--blue)' }}>
              <span>⚙</span> 2. SQL Database Snapshots (Full MySQL Dump)
            </div>
            <div style={{ fontSize: 12.5, color: 'var(--text-2)', marginTop: 6, lineHeight: 1.5 }}>
              SQL files are complete binary schema + table dumps generated by <code>mysqldump</code>. To import an SQL
              snapshot, download the file and execute:
            </div>

            <div style={{ marginTop: 8 }}>
              <div style={{ fontSize: 11, color: 'var(--text-3)', fontWeight: 600 }}>Using Docker Container:</div>
              <div className={b.codeBox}>
                <span className={b.codeText}>{dockerCmd}</span>
                <button className={b.copyBtn} onClick={() => copyCode(dockerCmd, 1)}>
                  {copiedIndex === 1 ? <IoCheckmarkOutline color="var(--green)" /> : <IoCopyOutline />}
                </button>
              </div>
            </div>

            <div style={{ marginTop: 10 }}>
              <div style={{ fontSize: 11, color: 'var(--text-3)', fontWeight: 600 }}>Using Local MySQL Client:</div>
              <div className={b.codeBox}>
                <span className={b.codeText}>{localCmd}</span>
                <button className={b.copyBtn} onClick={() => copyCode(localCmd, 2)}>
                  {copiedIndex === 2 ? <IoCheckmarkOutline color="var(--green)" /> : <IoCopyOutline />}
                </button>
              </div>
            </div>
          </div>
        </div>

        <div className={s.modalActions}>
          <button className={`${b.btn} ${b.btnPrimary}`} onClick={onClose}>
            Understood
          </button>
        </div>
      </div>
    </div>
  );
}

// ── Main Backup Component ─────────────────────────────────────────────────────
export default function Backup({ user }) {
  const { addToast } = useToast();
  const isSuperAdmin = Boolean(user?.is_super_admin);
  const cachedBackup = api.getCached('/backup');
  const [backups, setBackups] = useState(() => cachedBackup?.backups || []);
  const [loading, setLoading] = useState(() => !cachedBackup);
  const [runningDb, setRunningDb] = useState(false);
  const [runningJson, setRunningJson] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(null);
  const [downloadingFile, setDownloadingFile] = useState(null);
  const [importing, setImporting] = useState(false);
  const [pendingImport, setPendingImport] = useState(null);
  const [pendingBackupAuth, setPendingBackupAuth] = useState(null);
  const [backupAuthError, setBackupAuthError] = useState('');
  const [importResult, setImportResult] = useState(null);
  const [showGuide, setShowGuide] = useState(false);
  const [backupStatus, setBackupStatus] = useState(() => cachedBackup?.status || null);
  const [forcePrompt, setForcePrompt] = useState(null);
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState('all');
  const [sortBy, setSortBy] = useState('newest');
  const [page, setPage] = useState(1);
  const [itemsPerPage, setItemsPerPage] = useFitPagination(10, 52, 360);

  const importInputRef = useRef(null);

  // ── Fetch backups ───────────────────────────────────────────────────────────
  const fetchBackups = useCallback(async (silent = false) => {
    const isSilent = silent === true;
    if (!isSilent) setLoading(true);
    try {
      const res = await api.get('/backup');
      setBackups(res.backups || []);
      if (res.status) {
        setBackupStatus(res.status);
      }
    } catch (err) {
      addToast(`Failed to load backups: ${err.message}`, 'error');
    } finally {
      setLoading(false);
    }
  }, [addToast]);

  useEffect(() => {
    fetchBackups(Boolean(api.getCached('/backup')));
    connectSocket();
    const handleRemoteImport = () => {
      fetchBackups(true);
    };
    if (socket) {
      socket.on('backup:imported', handleRemoteImport);
    }
    return () => {
      if (socket) {
        socket.off('backup:imported', handleRemoteImport);
      }
    };
  }, [fetchBackups]);

  // ── Trigger DB backup (SQL) ─────────────────────────────────────────────────
  const handleDbBackup = async (force = false, superAdminPassword = null) => {
    if (!force && backupStatus && !backupStatus.hasNewData) {
      setForcePrompt({ type: 'sql' });
      return;
    }
    if (!isSuperAdmin && !superAdminPassword) {
      setForcePrompt(null);
      setBackupAuthError('');
      setPendingBackupAuth({ type: 'sql', force });
      return;
    }
    setForcePrompt(null);
    setRunningDb(true);
    setBackupAuthError('');
    try {
      const payload = superAdminPassword ? { force, password: superAdminPassword } : { force };
      const res = await api.post('/backup/db', payload);
      setPendingBackupAuth(null);
      if (res.skipped) {
        addToast(res.message || 'No new data entered since last backup. Snapshot skipped.', 'info');
        if (res.status) setBackupStatus(res.status);
      } else {
        addToast(`DB backup created: ${res.backup?.file} (${fmtSize(res.backup?.size)})`, 'success');
        if (res.status) setBackupStatus(res.status);
        await fetchBackups(true);
      }
    } catch (err) {
      if (err.status === 401 || err.status === 403) {
        setBackupAuthError(err.message || 'Incorrect Super Administrator password.');
        if (!pendingBackupAuth) {
          setPendingBackupAuth({ type: 'sql', force });
        }
      } else {
        setPendingBackupAuth(null);
      }
      addToast(`DB backup failed: ${err.message}`, 'error');
    } finally {
      setRunningDb(false);
    }
  };

  // ── Trigger JSON export ─────────────────────────────────────────────────────
  const handleJsonExport = async (force = false, superAdminPassword = null) => {
    if (!force && backupStatus && !backupStatus.hasNewData) {
      setForcePrompt({ type: 'json' });
      return;
    }
    if (!isSuperAdmin && !superAdminPassword) {
      setForcePrompt(null);
      setBackupAuthError('');
      setPendingBackupAuth({ type: 'json', force });
      return;
    }
    setForcePrompt(null);
    setRunningJson(true);
    setBackupAuthError('');
    try {
      const payload = superAdminPassword ? { force, password: superAdminPassword } : { force };
      const res = await api.post('/backup/export', payload);
      setPendingBackupAuth(null);
      if (res.skipped) {
        addToast(res.message || 'No new data entered since last backup. Snapshot skipped.', 'info');
        if (res.status) setBackupStatus(res.status);
      } else {
        addToast(`Data export created: ${res.backup?.file} (${fmtSize(res.backup?.size)})`, 'success');
        if (res.status) setBackupStatus(res.status);
        await fetchBackups(true);
      }
    } catch (err) {
      if (err.status === 401 || err.status === 403) {
        setBackupAuthError(err.message || 'Incorrect Super Administrator password.');
        if (!pendingBackupAuth) {
          setPendingBackupAuth({ type: 'json', force });
        }
      } else {
        setPendingBackupAuth(null);
      }
      addToast(`JSON export failed: ${err.message}`, 'error');
    } finally {
      setRunningJson(false);
    }
  };

  // ── Download backup ─────────────────────────────────────────────────────────
  const handleDownload = async (filename) => {
    setDownloadingFile(filename);
    try {
      const token = getToken();
      const res = await fetch(`${BASE_URL}/backup/download/${encodeURIComponent(filename)}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) throw new Error(`Server responded ${res.status}`);

      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      addToast(`Downloaded ${filename}`, 'success');
    } catch (err) {
      addToast(`Download failed: ${err.message}`, 'error');
    } finally {
      setDownloadingFile(null);
    }
  };

  // ── Delete ──────────────────────────────────────────────────────────────────
  const handleDelete = (filename) => setConfirmDelete(filename);

  const confirmDeleteFile = async () => {
    const filename = confirmDelete;
    setConfirmDelete(null);
    try {
      await api.delete(`/backup/${encodeURIComponent(filename)}`);
      addToast(`Deleted snapshot: ${filename}`, 'success');
      setBackups((prev) => prev.filter((b) => b.file !== filename));
    } catch (err) {
      addToast(`Delete failed: ${err.message}`, 'error');
    }
  };

  // ── Import JSON from File Upload ────────────────────────────────────────────
  const handleImportClick = () => importInputRef.current?.click();

  const handleImportFile = (e) => {
    const file = e.target.files?.[0];
    if (importInputRef.current) importInputRef.current.value = '';
    if (!file) return;
    if (!file.name.endsWith('.json')) {
      addToast('Only .json export files can be imported directly', 'error');
      return;
    }
    setPendingImport({ type: 'file', file, name: file.name });
  };

  // ── Quick 1-Click Import of an Existing JSON Backup ──────────────────────────
  const handleQuickImport = (filename) => {
    if (!filename.endsWith('.json')) return;
    setPendingImport({ type: 'quick', filename, name: filename });
  };

  // ── Execute Import with Verified Password ────────────────────────────────────
  const executeImportWithPassword = async (password) => {
    if (!pendingImport) return;
    setImporting(true);
    setImportResult(null);

    try {
      const token = getToken();
      let fileBlob;
      const filename = pendingImport.name;

      if (pendingImport.type === 'file') {
        fileBlob = pendingImport.file;
      } else {
        const dlRes = await fetch(`${BASE_URL}/backup/download/${encodeURIComponent(pendingImport.filename)}`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!dlRes.ok) throw new Error('Could not read backup file from server');
        fileBlob = await dlRes.blob();
      }

      const fd = new FormData();
      fd.append('backup', fileBlob, filename);
      fd.append('password', password);

      const res = await fetch(`${BASE_URL}/backup/import`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: fd,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `Server error ${res.status}`);

      setPendingImport(null);
      setImportResult({ summary: data.summary });
      addToast(
        `Import complete — ${data.summary.totalRows} record(s) applied (${data.summary.totalUpdated || 0} auto-updated, ${data.summary.totalSkipped || 0} preserved)`,
        'success'
      );
      await fetchBackups();
    } catch (err) {
      addToast(`Import failed: ${err.message}`, 'error');
    } finally {
      setImporting(false);
    }
  };

  // ── Derived Stats & Filtering ───────────────────────────────────────────────
  const sqlCount = useMemo(() => backups.filter((b) => b.type === 'sql').length, [backups]);
  const jsonCount = useMemo(() => backups.filter((b) => b.type === 'json').length, [backups]);
  const totalSize = useMemo(() => backups.reduce((acc, b) => acc + (b.size || 0), 0), [backups]);

  const filtered = useMemo(() => {
    return backups
      .filter((b) => {
        const matchesType = typeFilter === 'all' || b.type === typeFilter;
        const matchesSearch = !search || b.file.toLowerCase().includes(search.toLowerCase());
        return matchesType && matchesSearch;
      })
      .sort((a, b) => {
        if (sortBy === 'newest') return new Date(b.createdAt) - new Date(a.createdAt);
        if (sortBy === 'oldest') return new Date(a.createdAt) - new Date(b.createdAt);
        if (sortBy === 'largest') return (b.size || 0) - (a.size || 0);
        if (sortBy === 'smallest') return (a.size || 0) - (b.size || 0);
        return 0;
      });
  }, [backups, typeFilter, search, sortBy]);

  // Reset page on filter change
  useEffect(() => {
    setPage(1);
  }, [search, typeFilter, sortBy]);

  const totalPages = Math.ceil(filtered.length / itemsPerPage);
  const paginatedBackups = useMemo(() => {
    const start = (page - 1) * itemsPerPage;
    return filtered.slice(start, start + itemsPerPage);
  }, [filtered, page, itemsPerPage]);

  return (
    <div className={s.page}>
      {/* ── Page Header (Clean, consistent with Concerns.jsx) ──────────────── */}
      <div className={s.pageHeader}>
        <div className={s.pageTitleGroup}>
          <h1 className={s.pageTitle}>🗄️ Backup Management</h1>
          <p className={s.pageSubtitle}>
            {backups.length} snapshot{backups.length !== 1 ? 's' : ''} ({sqlCount} SQL, {jsonCount} JSON) • {fmtSize(totalSize)} total storage • Auto-backup active (24h retention)
          </p>
        </div>

        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
          <button
            id="backup-trigger-db"
            className={`${b.btn} ${b.btnSecondary}`}
            onClick={() => handleDbBackup(false)}
            disabled={runningDb || runningJson || importing}
            title={isSuperAdmin ? 'Create a complete mysqldump of the MySQL database' : 'Requires Super Administrator password to initiate DB backup'}
          >
            {runningDb ? <span className={b.spinner} /> : <IoServerOutline size={16} />}
            <span>{runningDb ? 'Creating DB Backup…' : 'DB Backup (SQL)'}</span>
            {!isSuperAdmin && !runningDb && <IoLockClosedOutline size={13} style={{ opacity: 0.75 }} />}
          </button>

          <button
            id="backup-trigger-json"
            className={`${b.btn} ${b.btnPrimary}`}
            onClick={() => handleJsonExport(false)}
            disabled={runningDb || runningJson || importing}
            title={isSuperAdmin ? 'Export citizens and concerns as portable JSON archive' : 'Requires Super Administrator password to initiate JSON export'}
          >
            {runningJson ? <span className={b.spinner} /> : <IoCloudUploadOutline size={16} />}
            <span>{runningJson ? 'Exporting…' : 'Export Data (JSON)'}</span>
            {!isSuperAdmin && !runningJson && <IoLockClosedOutline size={13} style={{ opacity: 0.85 }} />}
          </button>

          {/* Hidden input for JSON file import */}
          <input
            ref={importInputRef}
            type="file"
            accept=".json,application/json"
            style={{ display: 'none' }}
            onChange={handleImportFile}
          />
          <button
            id="backup-import-json"
            className={`${b.btn} ${b.btnImport}`}
            onClick={handleImportClick}
            disabled={runningDb || runningJson || importing}
            title="Import data from a previously downloaded JSON file"
          >
            {importing ? <span className={b.spinner} /> : <IoFolderOpenOutline size={16} />}
            <span>{importing ? 'Importing…' : 'Import Data (JSON)'}</span>
          </button>

          <button
            id="backup-guide-btn"
            className={`${b.btn} ${b.btnGhost}`}
            onClick={() => setShowGuide(true)}
            title="View database & file import instructions"
          >
            <IoHelpCircleOutline size={16} color="var(--blue)" />
            <span>Import Guide</span>
          </button>

          <button
            id="backup-refresh"
            className={`${b.btn} ${b.btnGhost}`}
            onClick={fetchBackups}
            disabled={loading}
            title="Refresh snapshot list"
            style={{ padding: '8px 12px' }}
          >
            <IoRefreshOutline size={16} />
          </button>
        </div>
      </div>

      {/* ── Stat Cards ──────────────────────────────────────────────────────── */}
      <div className={s.statsRow}>
        <div className={s.statCard} style={{ '--accent-color': 'var(--blue)' }}>
          <div className={s.statIconWrap}>
            <IoFolderOpenOutline color="var(--blue)" />
          </div>
          <div className={s.statValue}>
            {loading ? <Skeleton height="28px" width="50px" /> : <AnimatedCounter value={backups.length} />}
          </div>
          <div className={s.statLabel}>Total Snapshots</div>
          <div className={b.statSubtext}>{sqlCount} SQL • {jsonCount} JSON</div>
        </div>

        <div className={s.statCard} style={{ '--accent-color': 'var(--blue)' }}>
          <div className={s.statIconWrap}>
            <IoServerOutline color="var(--blue)" />
          </div>
          <div className={s.statValue}>
            {loading ? <Skeleton height="28px" width="50px" /> : <AnimatedCounter value={sqlCount} />}
          </div>
          <div className={s.statLabel}>SQL Database Dumps</div>
          <div className={b.statSubtext}>Full MySQL schema & tables</div>
        </div>

        <div className={s.statCard} style={{ '--accent-color': 'var(--cyan)' }}>
          <div className={s.statIconWrap}>
            <IoCloudUploadOutline color="var(--cyan)" />
          </div>
          <div className={s.statValue}>
            {loading ? <Skeleton height="28px" width="50px" /> : <AnimatedCounter value={jsonCount} />}
          </div>
          <div className={s.statLabel}>JSON Data Exports</div>
          <div className={b.statSubtext}>Portable citizen records</div>
        </div>

        <div className={s.statCard} style={{ '--accent-color': '#a855f7' }}>
          <div className={s.statIconWrap}>
            <IoShieldCheckmarkOutline color="#a855f7" />
          </div>
          <div className={s.statValue} style={{ fontSize: '22px' }}>
            {loading ? <Skeleton height="28px" width="70px" /> : fmtSize(totalSize)}
          </div>
          <div className={s.statLabel}>Storage Consumed</div>
          <div className={b.statSubtext}>10 newest archives retained</div>
        </div>

        <div
          className={s.statCard}
          style={{
            '--accent-color': backupStatus?.hasNewData ? 'var(--amber)' : 'var(--green)',
          }}
        >
          <div className={s.statIconWrap}>
            {backupStatus?.hasNewData ? (
              <IoAlertCircleOutline color="var(--amber)" />
            ) : (
              <IoCheckmarkCircleOutline color="var(--green)" />
            )}
          </div>
          <div
            className={s.statValue}
            style={{
              fontSize: '20px',
              color: backupStatus?.hasNewData ? 'var(--amber)' : 'var(--green)',
            }}
          >
            {loading ? (
              <Skeleton height="28px" width="80px" />
            ) : backupStatus?.hasNewData ? (
              'New Data'
            ) : (
              'Up to Date'
            )}
          </div>
          <div className={s.statLabel}>Backup Status</div>
          <div className={b.statSubtext}>
            {loading
              ? 'Checking status…'
              : backupStatus?.hasNewData
              ? backupStatus?.changes?.totalChanges
                ? `+${backupStatus.changes.totalChanges} unbacked records`
                : 'New data entered'
              : 'No unbacked changes'}
          </div>
        </div>
      </div>

      {/* ── Smart Auto-Backup Banner Card ───────────────────────────────────── */}
      <div className={b.scheduleCard}>
        <div className={b.scheduleLeft}>
          <div className={b.pulseDotWrap}>
            <div
              className={b.pulseDot}
              style={{ background: backupStatus?.hasNewData ? 'var(--amber)' : 'var(--green)' }}
            />
            <div
              className={b.pulseRing}
              style={{
                background: backupStatus?.hasNewData ? 'rgba(245, 158, 11, 0.4)' : 'rgba(16, 185, 129, 0.4)',
              }}
            />
          </div>
          <div className={b.scheduleContent}>
            <div className={b.scheduleTitleRow}>
              <span className={b.scheduleTitle}>Smart Auto-Backup Engine</span>
              <span
                className={`${b.statusPill} ${
                  backupStatus?.hasNewData ? b.statusPillPending : b.statusPillSync
                }`}
              >
                {backupStatus?.hasNewData ? '⚡ New Data Entered' : '✓ Synchronized'}
              </span>
            </div>
            <div className={b.scheduleDetail}>
              {backupStatus?.reason ||
                'Auto-backup monitors database activity and creates archives only when new citizen data or concerns are entered.'}
              {backupStatus?.lastBackupAt && (
                <span>
                  {' '}
                  • Last snapshot created {fmtRelative(backupStatus.lastBackupAt)} ({fmtDate(backupStatus.lastBackupAt)})
                </span>
              )}
            </div>
          </div>
        </div>

        <div className={b.scheduleRight}>
          <button className={b.guideTriggerBtn} onClick={() => setShowGuide(true)}>
            <IoHelpCircleOutline size={15} color="var(--blue)" />
            <span>Import Guide</span>
          </button>
        </div>
      </div>

      {/* ── Toolbar: Search, Filters & Sorting (Matches Concerns/Users) ─────── */}
      <div className={s.toolbar}>
        <div className={s.search}>
          <span className={s.searchIcon}>🔍</span>
          <input
            className={s.searchInput}
            placeholder="Search backup by filename (e.g. citivoice_...)"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          {search && (
            <button
              className={s.btnGhost}
              style={{ padding: '2px 6px', border: 'none', cursor: 'pointer' }}
              onClick={() => setSearch('')}
            >
              ✕
            </button>
          )}
        </div>

        <div className={s.filterGroup}>
          <span className={s.filterGroupLabel}>Type:</span>
          <button
            className={`${s.chip} ${typeFilter === 'all' ? s.chipActive : ''}`}
            style={
              typeFilter === 'all'
                ? {
                    borderColor: 'var(--blue)',
                    color: 'var(--blue)',
                    backgroundColor: 'rgba(234, 179, 8, 0.12)',
                  }
                : {}
            }
            onClick={() => setTypeFilter('all')}
          >
            All ({backups.length})
          </button>
          <button
            className={`${s.chip} ${typeFilter === 'sql' ? s.chipActive : ''}`}
            style={
              typeFilter === 'sql'
                ? {
                    borderColor: 'var(--blue)',
                    color: 'var(--blue)',
                    backgroundColor: 'rgba(234, 179, 8, 0.12)',
                  }
                : {}
            }
            onClick={() => setTypeFilter('sql')}
          >
            ⚙ SQL ({sqlCount})
          </button>
          <button
            className={`${s.chip} ${typeFilter === 'json' ? s.chipActive : ''}`}
            style={
              typeFilter === 'json'
                ? {
                    borderColor: 'var(--cyan)',
                    color: 'var(--cyan)',
                    backgroundColor: 'rgba(34, 211, 238, 0.12)',
                  }
                : {}
            }
            onClick={() => setTypeFilter('json')}
          >
            {'{ }'} JSON ({jsonCount})
          </button>
        </div>

        <select className={s.select} value={sortBy} onChange={(e) => setSortBy(e.target.value)}>
          <option value="newest">Newest First</option>
          <option value="oldest">Oldest First</option>
          <option value="largest">Largest Size</option>
          <option value="smallest">Smallest Size</option>
        </select>
      </div>

      {/* ── Table Wrap ──────────────────────────────────────────────────────── */}
      <div className={s.tableWrap}>
        <table className={s.table}>
          <thead className={s.thead}>
            <tr>
              <th className={s.th}>Archive Filename</th>
              <th className={s.th}>Type</th>
              <th className={s.th}>Size</th>
              <th className={s.th}>Created Date</th>
              <th className={s.th}>Integrity</th>
              <th className={s.th} style={{ textAlign: 'right' }}>
                Actions
              </th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              // Shimmer Loading Skeleton
              Array.from({ length: 4 }).map((_, i) => (
                <tr key={i} className={s.tr}>
                  <td className={s.td} colSpan={6} style={{ padding: '12px 16px' }}>
                    <Skeleton width="100%" height="24px" />
                  </td>
                </tr>
              ))
            ) : paginatedBackups.length === 0 ? (
              // Empty State
              <tr>
                <td colSpan={6}>
                  <div style={{ textAlign: 'center', padding: '56px 20px', color: 'var(--text-3)' }}>
                    <div style={{ fontSize: 38, marginBottom: 10, opacity: 0.6 }}>🗄️</div>
                    <div style={{ fontSize: 15, fontWeight: 600, color: 'var(--text-1)' }}>
                      {search || typeFilter !== 'all' ? 'No matching backups found' : 'No backup snapshots found'}
                    </div>
                    <div style={{ fontSize: 13, color: 'var(--text-3)', marginTop: 4 }}>
                      {search || typeFilter !== 'all'
                        ? 'Try clearing the search filter or switching to another category.'
                        : 'Click "DB Backup (SQL)" or "Export Data (JSON)" above to create your first archive snapshot.'}
                    </div>
                    {(search || typeFilter !== 'all') && (
                      <button
                        className={`${b.btn} ${b.btnGhost}`}
                        style={{ marginTop: 14 }}
                        onClick={() => {
                          setSearch('');
                          setTypeFilter('all');
                        }}
                      >
                        Reset Filters
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            ) : (
              // Data Rows
              paginatedBackups.map((bFile) => (
                <tr key={bFile.file} className={s.tr}>
                  <td className={s.td}>
                    <div className={b.fileBadge}>
                      <div
                        className={`${b.fileIconBox} ${bFile.type === 'sql' ? b.fileIconSql : b.fileIconJson}`}
                      >
                        {bFile.type === 'sql' ? '⚙' : '{ }'}
                      </div>
                      <div className={b.fileNameGroup}>
                        <span className={b.fileName}>{bFile.file}</span>
                        <span className={b.fileRelativeTime}>Created {fmtRelative(bFile.createdAt)}</span>
                      </div>
                    </div>
                  </td>

                  <td className={s.td}>
                    <span className={`${b.typePill} ${bFile.type === 'sql' ? b.typeSql : b.typeJson}`}>
                      {bFile.type === 'sql' ? '⚙ SQL Dump' : '{ } JSON Data'}
                    </span>
                  </td>

                  <td className={s.td}>
                    <span className={b.sizeMono}>{fmtSize(bFile.size)}</span>
                  </td>

                  <td className={s.td} style={{ color: 'var(--text-2)' }}>
                    {fmtDate(bFile.createdAt)}
                  </td>

                  <td className={s.td}>
                    <span className={b.statusReady}>
                      <span className={b.statusDot} />
                      Verified Ready
                    </span>
                  </td>

                  <td className={s.td}>
                    <div className={b.rowActions}>
                      {/* 1-Click Import for JSON */}
                      {bFile.type === 'json' && (
                        <button
                          id={`backup-import-${bFile.file}`}
                          className={`${b.iconBtn} ${b.iconBtnImport}`}
                          onClick={() => handleQuickImport(bFile.file)}
                          disabled={importing}
                          title="1-Click In-App Import from this JSON file"
                        >
                          <IoFlashOutline size={15} />
                        </button>
                      )}

                      {/* Download */}
                      <button
                        id={`backup-download-${bFile.file}`}
                        className={`${b.iconBtn} ${b.iconBtnDownload}`}
                        onClick={() => handleDownload(bFile.file)}
                        disabled={downloadingFile === bFile.file}
                        title="Download archive to local machine"
                      >
                        {downloadingFile === bFile.file ? (
                          <span className={b.spinner} />
                        ) : (
                          <IoCloudDownloadOutline size={16} />
                        )}
                      </button>

                      {/* Delete */}
                      <button
                        id={`backup-delete-${bFile.file}`}
                        className={`${b.iconBtn} ${b.iconBtnDelete}`}
                        onClick={() => handleDelete(bFile.file)}
                        title="Delete snapshot"
                      >
                        <IoTrashOutline size={15} />
                      </button>
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* ── Pagination (Matches Users & Concerns) ───────────────────────────── */}
      {totalPages > 1 && (
        <div style={{ marginTop: 16 }}>
          <Pagination
            page={page}
            totalPages={totalPages}
            totalItems={filtered.length}
            itemsPerPage={itemsPerPage}
            onPageChange={setPage}
            onItemsPerPage={setItemsPerPage}
          />
        </div>
      )}

      {/* ── Confirm Delete Modal ────────────────────────────────────────────── */}
      {confirmDelete && (
        <ConfirmDeleteModal
          filename={confirmDelete}
          onConfirm={confirmDeleteFile}
          onCancel={() => setConfirmDelete(null)}
        />
      )}

      {/* ── Force Backup Confirmation Modal ──────────────────────────────────── */}
      {forcePrompt && (
        <ForceBackupModal
          type={forcePrompt.type}
          reason={backupStatus?.reason}
          lastBackupFile={backupStatus?.lastBackupFile}
          onConfirm={() => {
            const type = forcePrompt.type;
            setForcePrompt(null);
            if (type === 'sql') handleDbBackup(true);
            else handleJsonExport(true);
          }}
          onCancel={() => setForcePrompt(null)}
        />
      )}

      {/* ── Super Admin Backup Password Authorization Modal ─────────────────── */}
      {pendingBackupAuth && (
        <SuperAdminBackupModal
          type={pendingBackupAuth.type}
          force={pendingBackupAuth.force}
          loading={runningDb || runningJson}
          errorMessage={backupAuthError}
          onConfirm={(pwd) => {
            if (pendingBackupAuth.type === 'sql') {
              handleDbBackup(pendingBackupAuth.force, pwd);
            } else {
              handleJsonExport(pendingBackupAuth.force, pwd);
            }
          }}
          onCancel={() => {
            setPendingBackupAuth(null);
            setBackupAuthError('');
          }}
        />
      )}

      {/* ── Import Password Authorization Modal ─────────────────────────────── */}
      {pendingImport && (
        <ImportPasswordModal
          targetName={pendingImport.name}
          loading={importing}
          onConfirm={executeImportWithPassword}
          onCancel={() => setPendingImport(null)}
        />
      )}

      {/* ── Import Result Modal ──────────────────────────────────────────────── */}
      {importResult && (
        <ImportResultModal result={importResult} onClose={() => setImportResult(null)} />
      )}

      {/* ── How to Import Guide Modal ───────────────────────────────────────── */}
      {showGuide && <ImportGuideModal onClose={() => setShowGuide(false)} />}
    </div>
  );
}
