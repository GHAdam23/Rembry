import { useState } from 'react';
import { Modal } from './common';
import { Icon } from './Icon';
import { toast, useInventory, useLocalState } from '../state';
import { buildClaimPdf, emptyClaim, type ClaimEntry, type ClaimInfo, type ClaimOptions } from '../lib/claimPdf';
import { downloadBlob } from '../lib/export';

/** Collects claim details and builds the insurance PDF for the chosen rows. */
export function ClaimDialog({ entries, fileBase, onClose }: { entries: ClaimEntry[]; fileBase: string; onClose: () => void }) {
  const inv = useInventory();
  const [info, setInfo] = useLocalState<ClaimInfo>('rembry.claim.info', emptyClaim);
  const [opts, setOpts] = useLocalState<ClaimOptions>('rembry.claim.opts', { photos: 1, details: true });
  const [busy, setBusy] = useState<string | null>(null);
  const set = (k: keyof ClaimInfo) => (e: { target: { value: string } }) => setInfo({ ...emptyClaim, ...info, [k]: e.target.value });
  const v = { ...emptyClaim, ...info };

  const build = async () => {
    setBusy('Preparing…');
    try {
      const blob = await buildClaimPdf(inv, entries, v, opts, setBusy);
      downloadBlob(blob, `${fileBase} - Insurance claim.pdf`);
      onClose();
    } catch (e) {
      toast(`PDF failed: ${(e as Error).message}`, { tone: 'error' });
    } finally {
      setBusy(null);
    }
  };

  return (
    <Modal
      title="Insurance claim PDF"
      onClose={onClose}
      wide
      footer={
        <>
          <span className="muted small">
            {entries.length} item{entries.length === 1 ? '' : 's'} from the rows you selected
          </span>
          <span className="grow" />
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" onClick={() => void build()} disabled={!!busy || !entries.length}>
            <Icon name="file" size={16} /> {busy ?? 'Create PDF'}
          </button>
        </>
      }
    >
      <p className="muted small">Everything here is optional and stays on this device. It’s printed on the cover page.</p>
      <div className="grid2">
        <label className="stack">
          Document title
          <input value={v.title} onChange={set('title')} />
        </label>
        <label className="stack">
          Policyholder
          <input value={v.policyholder} onChange={set('policyholder')} autoComplete="name" />
        </label>
        <label className="stack">
          Insured address
          <input value={v.address} onChange={set('address')} autoComplete="street-address" />
        </label>
        <label className="stack">
          Insurance company
          <input value={v.insurer} onChange={set('insurer')} />
        </label>
        <label className="stack">
          Policy number
          <input value={v.policyNumber} onChange={set('policyNumber')} />
        </label>
        <label className="stack">
          Claim number
          <input value={v.claimNumber} onChange={set('claimNumber')} />
        </label>
        <label className="stack">
          Date of loss
          <input type="date" value={v.lossDate} onChange={set('lossDate')} />
        </label>
        <label className="stack">
          Cause of loss
          <input value={v.lossCause} onChange={set('lossCause')} placeholder="e.g. Burglary, fire, water damage" list="loss-causes" />
          <datalist id="loss-causes">
            {['Burglary / theft', 'Fire', 'Smoke damage', 'Water damage', 'Storm damage', 'Flood', 'Accidental damage', 'Lost'].map((c) => (
              <option key={c} value={c} />
            ))}
          </datalist>
        </label>
      </div>
      <label className="stack">
        Notes for the adjuster
        <textarea rows={3} value={v.notes} onChange={set('notes')} />
      </label>
      <div className="row gap wrap">
        <label className="stack">
          Photos per item
          <select value={opts.photos} onChange={(e) => setOpts({ ...opts, photos: Number(e.target.value) as ClaimOptions['photos'] })}>
            <option value={0}>None</option>
            <option value={1}>Main photo</option>
            <option value={4}>Up to 4</option>
          </select>
        </label>
        <label className="check">
          <input type="checkbox" checked={opts.details} onChange={(e) => setOpts({ ...opts, details: e.target.checked })} /> A detail section for each item (all fields, photos, receipts)
        </label>
      </div>
      <p className="muted small">
        Tip: for theft or damage, tick “Include archived” on the export page so items you marked lost, stolen or damaged are included with where they were.
      </p>
    </Modal>
  );
}
