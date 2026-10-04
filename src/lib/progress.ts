import type { SyncJob } from '../types.js';

/** Overall sync progress (appointments ≈ 55%, sales-index ≈ 5%, sale details ≈ 37%, clients ≈ 3%). */
export function overallPercent(job: SyncJob): number {
    const both = job.steps.appointments && job.steps.sales;
    const aOnly = job.steps.appointments && !job.steps.sales;
    const staffN = Math.max(1, job.staffIds.length);
    const detN = Math.max(1, job.detailIds.length);
    const cliN = Math.max(1, job.clientsTotal);
    const cliP = Math.min(1, job.stats.clientsFetched / cliN);
    if (job.status === 'done' || job.phase === 'done') return 100;
    switch (job.phase) {
        case 'staff': return 2;
        case 'appointments': {
            const p = (job.staffIndex / staffN) * 100;
            return both ? Math.round(2 + p * 0.53) : Math.round(2 + p * 0.94);
        }
        case 'sales-index': return both ? 57 : 10;
        case 'sales-details': {
            const p = (job.detailIndex / detN) * 100;
            return both ? Math.round(60 + p * 0.37) : aOnly ? 97 : Math.round(12 + p * 0.84);
        }
        case 'clients': {
            const p = Math.round(cliP * 100);
            return both ? Math.min(99, 97 + Math.round(p * 0.02)) : Math.min(99, 96 + Math.round(p * 0.03));
        }
        default: return 0;
    }
}

/** Short human phase label for tooltips. */
export function phaseLabel(job: SyncJob): string {
    switch (job.phase) {
        case 'staff': return 'Reading your team list';
        case 'appointments': return `Appointments, person ${Math.min(job.staffIndex + 1, job.staffIds.length)} of ${job.staffIds.length}`;
        case 'sales-index': return `Finding sales, ${job.saleIds.length.toLocaleString()} found`;
        case 'sales-details': return `Sale details, ${job.detailIndex.toLocaleString()} of ${job.detailIds.length.toLocaleString()}`;
        case 'clients': return job.clientsTotal > 0
            ? `Client list, ${job.stats.clientsFetched.toLocaleString()} of ${job.clientsTotal.toLocaleString()}`
            : 'Client list';
        default: return 'Finishing up';
    }
}