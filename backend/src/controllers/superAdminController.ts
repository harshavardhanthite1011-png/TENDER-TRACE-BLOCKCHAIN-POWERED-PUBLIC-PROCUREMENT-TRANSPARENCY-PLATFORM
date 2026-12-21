import { Request, Response, NextFunction } from 'express';
import { dbStore } from '../db/prisma';
import { formatPaiseToINR, SEPOLIA_CHAIN_ID, SEPOLIA_NETWORK_NAME } from '@tendertrace/shared';
import { getDeployedContractAddress } from '../config/blockchain';
import { blockchainSyncService } from '../services/blockchainSyncService';
import { tenderBlockchainIndexer } from '../services/blockchainIndexer';
import { buildPublicVerificationMeta, isOversightEntity, OVERSIGHT_ENTITIES } from '../services/governanceHelpers';
import { buildOversightCsv } from '../services/governanceStoreLogic';

export class SuperAdminController {
  static async getOverview(_req: Request, res: Response, next: NextFunction) {
    try {
      const overview = await dbStore.getGovernanceOverview();
      return res.json({
        success: true,
        data: overview,
      });
    } catch (err) {
      next(err);
    }
  }

  static async listTenders(req: Request, res: Response, next: NextFunction) {
    try {
      const { search, filter, page, limit } = req.query as Record<string, string | undefined>;
      const result = await dbStore.listTendersForGovernance({
        search,
        filter,
        page: page ? Number(page) : undefined,
        limit: limit ? Number(limit) : undefined,
      });

      const enriched = result.records.map((t: any) => ({
        ...t,
        ...buildPublicVerificationMeta(t),
        estimatedBudgetFormatted: formatPaiseToINR(t.estimatedBudgetPaise || '0'),
      }));

      return res.json({
        success: true,
        ...result,
        records: enriched,
      });
    } catch (err) {
      next(err);
    }
  }

  static async getTenderDetail(req: Request, res: Response, next: NextFunction) {
    try {
      const { id } = req.params;
      const tender = await dbStore.getTenderGovernanceDetail(id);
      if (!tender) {
        return res.status(404).json({ success: false, error: 'Tender not found.' });
      }

      let blockchainVerification: any = {
        checked: false,
        network: SEPOLIA_NETWORK_NAME,
        chainId: SEPOLIA_CHAIN_ID,
        contractAddress: getDeployedContractAddress('TenderManagement'),
        isValid: false,
        status: tender.blockchainTxHash ? 'PENDING_CHECK' : 'OFF_CHAIN_DRAFT',
      };

      if (tender.blockchainTxHash && /^0x[0-9a-fA-F]{64}$/.test(tender.blockchainTxHash)) {
        try {
          const verified = await blockchainSyncService.verifyTransaction(tender.blockchainTxHash);
          blockchainVerification = {
            checked: true,
            network: SEPOLIA_NETWORK_NAME,
            chainId: SEPOLIA_CHAIN_ID,
            contractAddress: getDeployedContractAddress('TenderManagement'),
            txHash: tender.blockchainTxHash,
            ...verified,
          };
        } catch (err: any) {
          blockchainVerification = {
            checked: true,
            network: SEPOLIA_NETWORK_NAME,
            chainId: SEPOLIA_CHAIN_ID,
            contractAddress: getDeployedContractAddress('TenderManagement'),
            txHash: tender.blockchainTxHash,
            isValid: false,
            error: err?.message || 'Unable to query Ethereum Sepolia RPC.',
          };
        }
      }

      return res.json({
        success: true,
        data: {
          ...tender,
          ...buildPublicVerificationMeta(tender),
          estimatedBudgetFormatted: formatPaiseToINR(tender.estimatedBudgetPaise || '0'),
          blockchainVerification,
        },
      });
    } catch (err) {
      next(err);
    }
  }

  static async approveTender(req: Request, res: Response, next: NextFunction) {
    try {
      const { id } = req.params;
      const { reason } = req.body || {};
      const result = await dbStore.transitionTenderVerification({
        tenderId: id,
        actorId: req.user!.id,
        actorRole: req.user!.role,
        action: 'APPROVE',
        reason,
        ipAddress: req.ip,
      });

      return res.json({
        success: true,
        message: 'Tender verified and approved by Super Admin.',
        data: result,
      });
    } catch (err) {
      next(err);
    }
  }

  static async rejectTender(req: Request, res: Response, next: NextFunction) {
    try {
      const { id } = req.params;
      const { reason } = req.body;
      const result = await dbStore.transitionTenderVerification({
        tenderId: id,
        actorId: req.user!.id,
        actorRole: req.user!.role,
        action: 'REJECT',
        reason,
        ipAddress: req.ip,
      });

      return res.json({
        success: true,
        message: 'Tender marked REJECTED; historical blockchain records remain preserved.',
        data: result,
      });
    } catch (err) {
      next(err);
    }
  }

  static async suspendTender(req: Request, res: Response, next: NextFunction) {
    try {
      const { id } = req.params;
      const { reason } = req.body;
      const result = await dbStore.transitionTenderVerification({
        tenderId: id,
        actorId: req.user!.id,
        actorRole: req.user!.role,
        action: 'SUSPEND',
        reason,
        ipAddress: req.ip,
      });

      return res.json({
        success: true,
        message: 'Tender marked SUSPENDED pending further investigation.',
        data: result,
      });
    } catch (err) {
      next(err);
    }
  }

  static async cancelTender(req: Request, res: Response, next: NextFunction) {
    try {
      const { id } = req.params;
      const { reason } = req.body;
      const result = await dbStore.transitionTenderVerification({
        tenderId: id,
        actorId: req.user!.id,
        actorRole: req.user!.role,
        action: 'CANCEL',
        reason,
        ipAddress: req.ip,
      });

      return res.json({
        success: true,
        message: 'Tender marked CANCELLED administratively; immutable blockchain hash preserved.',
        data: result,
      });
    } catch (err) {
      next(err);
    }
  }

  static async archiveTender(req: Request, res: Response, next: NextFunction) {
    try {
      const { id } = req.params;
      const { reason } = req.body;
      const result = await dbStore.transitionTenderVerification({
        tenderId: id,
        actorId: req.user!.id,
        actorRole: req.user!.role,
        action: 'ARCHIVE',
        reason,
        ipAddress: req.ip,
      });

      return res.json({
        success: true,
        message: 'Tender softly archived; all audit logs, evidence, and linked records preserved.',
        data: result,
      });
    } catch (err) {
      next(err);
    }
  }

  static async flagSuspicious(req: Request, res: Response, next: NextFunction) {
    try {
      const { id } = req.params;
      const { isSuspicious, reason } = req.body;
      const updated = await dbStore.flagTenderSuspicious({
        tenderId: id,
        actorId: req.user!.id,
        actorRole: req.user!.role,
        isSuspicious: Boolean(isSuspicious),
        reason,
        ipAddress: req.ip,
      });

      return res.json({
        success: true,
        message: isSuspicious ? 'Tender flagged as suspicious.' : 'Suspicious flag cleared.',
        data: updated,
      });
    } catch (err) {
      next(err);
    }
  }

  static async hardDeleteDuplicateTestTender(req: Request, res: Response, next: NextFunction) {
    try {
      const { id } = req.params;
      const { reason } = req.body;
      const deleted = await dbStore.hardDeleteDuplicateTestTender({
        tenderId: id,
        actorId: req.user!.id,
        actorRole: req.user!.role,
        reason,
        ipAddress: req.ip,
      });

      return res.json({
        success: true,
        message: 'Eligible non-financial duplicate test record deleted and audited.',
        data: deleted,
      });
    } catch (err) {
      next(err);
    }
  }

  static async listUsers(req: Request, res: Response, next: NextFunction) {
    try {
      const { search, role, status, page, limit } = req.query as Record<string, string | undefined>;
      const result = await dbStore.getUsersForGovernance({
        search,
        role,
        status,
        page: page ? Number(page) : undefined,
        limit: limit ? Number(limit) : undefined,
      });

      return res.json({
        success: true,
        ...result,
      });
    } catch (err) {
      next(err);
    }
  }

  static async suspendUser(req: Request, res: Response, next: NextFunction) {
    try {
      const { id } = req.params;
      const { reason } = req.body;
      const updated = await dbStore.suspendOrReinstateUser({
        targetUserId: id,
        actorId: req.user!.id,
        actorRole: req.user!.role,
        suspend: true,
        reason,
        ipAddress: req.ip,
      });

      return res.json({
        success: true,
        message: `User '${updated?.email}' suspended.`,
        data: updated,
      });
    } catch (err) {
      next(err);
    }
  }

  static async reinstateUser(req: Request, res: Response, next: NextFunction) {
    try {
      const { id } = req.params;
      const { reason } = req.body;
      const updated = await dbStore.suspendOrReinstateUser({
        targetUserId: id,
        actorId: req.user!.id,
        actorRole: req.user!.role,
        suspend: false,
        reason,
        ipAddress: req.ip,
      });

      return res.json({
        success: true,
        message: `User '${updated?.email}' reinstated.`,
        data: updated,
      });
    } catch (err) {
      next(err);
    }
  }

  static async inspectDatabase(req: Request, res: Response, next: NextFunction) {
    try {
      const { entity } = req.params;
      if (!isOversightEntity(entity)) {
        return res.status(400).json({
          success: false,
          error: `Unsupported oversight entity '${entity}'. Allowed: ${OVERSIGHT_ENTITIES.join(', ')}`,
        });
      }

      const { search, status, dateFrom, dateTo, page, limit } = req.query as Record<string, string | undefined>;
      const result = await dbStore.inspectDatabaseEntity({
        entity,
        search,
        status,
        dateFrom,
        dateTo,
        page: page ? Number(page) : undefined,
        limit: limit ? Number(limit) : undefined,
      });

      return res.json({
        success: true,
        entity,
        ...result,
      });
    } catch (err) {
      next(err);
    }
  }

  static async inspectDatabaseDetail(req: Request, res: Response, next: NextFunction) {
    try {
      const { entity, id } = req.params;
      if (!isOversightEntity(entity)) {
        return res.status(400).json({
          success: false,
          error: `Unsupported oversight entity '${entity}'. Allowed: ${OVERSIGHT_ENTITIES.join(', ')}`,
        });
      }

      const record = await dbStore.inspectDatabaseRecordDetail(entity, id);
      if (!record) {
        return res.status(404).json({ success: false, error: `${entity} record not found.` });
      }

      return res.json({
        success: true,
        entity,
        data: record,
      });
    } catch (err) {
      next(err);
    }
  }

  static async exportCsv(req: Request, res: Response, next: NextFunction) {
    try {
      const { entity } = req.params;
      if (!isOversightEntity(entity)) {
        return res.status(400).json({
          success: false,
          error: `Unsupported oversight export entity '${entity}'.`,
        });
      }

      const { search, status, dateFrom, dateTo } = req.query as Record<string, string | undefined>;
      const result = await dbStore.inspectDatabaseEntity({
        entity,
        search,
        status,
        dateFrom,
        dateTo,
        page: 1,
        limit: 1000,
      });

      const csv = buildOversightCsv(entity, result.records);

      await dbStore.createAuditLog({
        userId: req.user!.id,
        userRole: req.user!.role,
        action: 'DATABASE_EXPORT',
        resourceType: entity,
        resourceId: null,
        newValue: `${result.records.length} rows exported`,
        reason: 'Authorized Super Admin CSV oversight export',
        details: { entity, exportedCount: result.records.length, search: search || null, status: status || null },
        ipAddress: req.ip,
      });

      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="tendertrace-${entity}-${new Date().toISOString().slice(0, 10)}.csv"`);
      return res.send(csv);
    } catch (err) {
      next(err);
    }
  }

  static async getAuditLogs(req: Request, res: Response, next: NextFunction) {
    try {
      const { search, action, resourceType, userId, dateFrom, dateTo, page, limit } = req.query as Record<string, string | undefined>;
      const result = await dbStore.getGovernanceAuditLogs({
        search,
        action,
        resourceType,
        userId,
        dateFrom,
        dateTo,
        page: page ? Number(page) : undefined,
        limit: limit ? Number(limit) : undefined,
      });

      return res.json({
        success: true,
        ...result,
      });
    } catch (err) {
      next(err);
    }
  }

  static async syncTenders(req: Request, res: Response, next: NextFunction) {
    try {
      const txHash = typeof req.body?.txHash === 'string' ? req.body.txHash.trim() : '';
      if (txHash) {
        const synced = await blockchainSyncService.synchronizeTenderFromReceipt({
          txHash,
          actorId: req.user!.id,
          actorRole: req.user!.role,
          auditIp: req.ip,
        });
        if (!synced.isValid || !synced.tender) {
          return res.status(synced.status === 'PENDING' ? 202 : 400).json({
            success: false,
            syncStatus: synced.status || 'FAILED',
            error: synced.error || 'Unable to verify or synchronize transaction.',
          });
        }
        return res.json({
          success: true,
          message: synced.alreadySynced
            ? 'Tender was already synchronized in PostgreSQL.'
            : 'Verified on-chain transaction and synchronized tender into PostgreSQL.',
          data: {
            alreadySynced: Boolean(synced.alreadySynced),
            tender: synced.tender,
          },
        });
      }

      const summary = await tenderBlockchainIndexer.syncOnce();
      const status = await tenderBlockchainIndexer.getStatus();
      return res.json({
        success: true,
        message: `Blockchain reconciliation finished (new synced: ${summary.reconciledCount + summary.eventsProcessed}, already synced: ${summary.alreadySyncedCount}).`,
        data: {
          summary,
          status,
        },
      });
    } catch (err) {
      next(err);
    }
  }

  static async getIndexerStatus(_req: Request, res: Response, next: NextFunction) {
    try {
      const status = await tenderBlockchainIndexer.getStatus();
      return res.json({
        success: true,
        data: status,
      });
    } catch (err) {
      next(err);
    }
  }
}
