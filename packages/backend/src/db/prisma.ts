import { PrismaClient } from '@prisma/client';
import { getInitialSeedData, InitialData } from './seedData';

// Attempt standard PrismaClient connection
export const prisma = new PrismaClient();

// Resilient in-memory store initialized with seed data
class ResilientDbStore {
  data: InitialData;

  constructor() {
    this.data = getInitialSeedData();
    console.log('📦 TenderTrace Database Store initialized with ₹50L Road Tender seed data');
  }

  // Users
  findUserByEmail(email: string) {
    return this.data.users.find((u) => u.email.toLowerCase() === email.toLowerCase());
  }

  findUserById(id: string) {
    return this.data.users.find((u) => u.id === id);
  }

  findUserByWallet(walletAddress: string) {
    return this.data.users.find(
      (u) => u.walletAddress && u.walletAddress.toLowerCase() === walletAddress.toLowerCase()
    );
  }

  createUser(userData: any) {
    const newUser = {
      id: `user-${Date.now()}`,
      isActive: true,
      createdAt: new Date(),
      ...userData,
    };
    this.data.users.push(newUser);
    return newUser;
  }

  updateUser(id: string, updates: any) {
    const user = this.findUserById(id);
    if (user) {
      Object.assign(user, updates);
    }
    return user;
  }

  // Tenders
  getTenders(filters: { status?: string; departmentId?: string; search?: string; category?: string } = {}) {
    let result = [...this.data.tenders];
    if (filters.status) {
      result = result.filter((t) => t.status === filters.status);
    }
    if (filters.departmentId) {
      result = result.filter((t) => t.departmentId === filters.departmentId);
    }
    if (filters.category) {
      result = result.filter((t) => t.category.toLowerCase() === filters.category!.toLowerCase());
    }
    if (filters.search) {
      const q = filters.search.toLowerCase();
      result = result.filter(
        (t) =>
          t.title.toLowerCase().includes(q) ||
          t.tenderNumber.toLowerCase().includes(q) ||
          t.category.toLowerCase().includes(q) ||
          t.location.toLowerCase().includes(q)
      );
    }
    return result;
  }

  getTenderById(id: string) {
    const tender = this.data.tenders.find((t) => t.id === id || t.tenderNumber === id);
    if (!tender) return null;
    const department = this.data.departments.find((d) => d.id === tender.departmentId);
    const bids = this.data.bids.filter((b) => b.tenderId === tender.id);
    const award = this.data.awards.find((a) => a.tenderId === tender.id);
    const project = this.data.projects.find((p) => p.tenderId === tender.id);
    return { ...tender, department, bids, award, project };
  }

  createTender(tenderData: any) {
    const newTender = {
      id: `tender-${Date.now()}`,
      status: 'DRAFT',
      createdAt: new Date(),
      ...tenderData,
    };
    this.data.tenders.unshift(newTender);
    return newTender;
  }

  updateTender(id: string, updates: any) {
    const tender = this.data.tenders.find((t) => t.id === id);
    if (tender) {
      Object.assign(tender, updates);
    }
    return tender;
  }

  // Bids
  getBidsForTender(tenderId: string) {
    return this.data.bids
      .filter((b) => b.tenderId === tenderId)
      .map((b) => {
        const contractor = this.data.contractors.find((c) => c.id === b.contractorId);
        return { ...b, contractor };
      });
  }

  createBid(bidData: any) {
    const newBid = {
      id: `bid-${Date.now()}`,
      status: 'SUBMITTED_COMMITMENT',
      submittedAt: new Date(),
      ...bidData,
    };
    this.data.bids.push(newBid);
    return newBid;
  }

  updateBid(id: string, updates: any) {
    const bid = this.data.bids.find((b) => b.id === id);
    if (bid) {
      Object.assign(bid, updates);
    }
    return bid;
  }

  createAward(awardData: any) {
    const newAward = {
      id: `award-${Date.now()}`,
      awardDate: new Date(),
      ...awardData,
    };
    this.data.awards.push(newAward);
    return newAward;
  }

  // Projects & Milestones
  getProjects() {
    return this.data.projects.map((p) => {
      const department = this.data.departments.find((d) => d.id === p.departmentId);
      const contractor = this.data.contractors.find((c) => c.id === p.contractorId);
      const milestones = this.data.milestones.filter((m) => m.projectId === p.id);
      return { ...p, department, contractor, milestones };
    });
  }

  getProjectById(id: string) {
    const project = this.data.projects.find((p) => p.id === id || p.projectCode === id);
    if (!project) return null;
    const department = this.data.departments.find((d) => d.id === project.departmentId);
    const contractor = this.data.contractors.find((c) => c.id === project.contractorId);
    const tender = this.data.tenders.find((t) => t.id === project.tenderId);
    const milestones = this.data.milestones
      .filter((m) => m.projectId === project.id)
      .sort((a, b) => a.sequenceNumber - b.sequenceNumber)
      .map((m) => {
        const evidenceList = this.data.evidence.filter((e) => e.milestoneId === m.id);
        const approvalsList = this.data.approvals.filter((a) => a.entityId === m.id);
        const payment = this.data.payments.find((py) => py.milestoneId === m.id);
        return { ...m, evidence: evidenceList, approvals: approvalsList, payment };
      });
    const paymentsList = this.data.payments.filter((py) => py.projectId === project.id);
    const complaintsList = this.data.complaints.filter((c) => c.projectId === project.id);

    return {
      ...project,
      department,
      contractor,
      tender,
      milestones,
      payments: paymentsList,
      complaints: complaintsList,
    };
  }

  createProject(projectData: any) {
    const newProject = {
      id: `prj-${Date.now()}`,
      disbursedAmountPaise: 0n,
      status: 'INITIALIZED',
      createdAt: new Date(),
      ...projectData,
    };
    this.data.projects.push(newProject);
    return newProject;
  }

  createMilestone(milestoneData: any) {
    const newMilestone = {
      id: `ms-${Date.now()}`,
      status: 'PENDING',
      ...milestoneData,
    };
    this.data.milestones.push(newMilestone);
    return newMilestone;
  }

  updateMilestone(id: string, updates: any) {
    const milestone = this.data.milestones.find((m) => m.id === id);
    if (milestone) {
      Object.assign(milestone, updates);
    }
    return milestone;
  }

  createEvidence(evidenceData: any) {
    const newEvidence = {
      id: `ev-${Date.now()}`,
      timestamp: new Date(),
      ...evidenceData,
    };
    this.data.evidence.push(newEvidence);
    return newEvidence;
  }

  createApproval(approvalData: any) {
    const newApproval = {
      id: `app-${Date.now()}`,
      approvedAt: new Date(),
      ...approvalData,
    };
    this.data.approvals.push(newApproval);
    return newApproval;
  }

  // Payments
  getPayments(filters: { projectId?: string; status?: string } = {}) {
    let result = [...this.data.payments];
    if (filters.projectId) {
      result = result.filter((p) => p.projectId === filters.projectId);
    }
    if (filters.status) {
      result = result.filter((p) => p.status === filters.status);
    }
    return result.map((p) => {
      const project = this.data.projects.find((pr) => pr.id === p.projectId);
      const milestone = this.data.milestones.find((m) => m.id === p.milestoneId);
      const requestedBy = this.data.users.find((u) => u.id === p.requestedById);
      const approvedBy = this.data.users.find((u) => u.id === p.approvedById);
      return { ...p, project, milestone, requestedBy, approvedBy };
    });
  }

  getPaymentById(id: string) {
    const p = this.data.payments.find((x) => x.id === id || x.paymentReference === id);
    if (!p) return null;
    const project = this.data.projects.find((pr) => pr.id === p.projectId);
    const milestone = this.data.milestones.find((m) => m.id === p.milestoneId);
    return { ...p, project, milestone };
  }

  createPayment(paymentData: any) {
    const newPayment = {
      id: `pay-${Date.now()}`,
      status: 'REQUESTED',
      requestedAt: new Date(),
      isSimulated: false,
      ...paymentData,
    };
    this.data.payments.push(newPayment);
    return newPayment;
  }

  updatePayment(id: string, updates: any) {
    const payment = this.data.payments.find((p) => p.id === id);
    if (payment) {
      Object.assign(payment, updates);
      if (updates.status === 'SETTLED') {
        const project = this.data.projects.find((pr) => pr.id === payment.projectId);
        if (project) {
          project.disbursedAmountPaise = (project.disbursedAmountPaise || 0n) + payment.amountPaise;
        }
      }
    }
    return payment;
  }

  // Audit Logs
  createAuditLog(logData: any) {
    const newLog = {
      id: `log-${Date.now()}`,
      createdAt: new Date(),
      ...logData,
    };
    this.data.auditLogs.unshift(newLog);
    return newLog;
  }

  getAuditLogs() {
    return this.data.auditLogs;
  }

  // Complaints
  createComplaint(complaintData: any) {
    const newComplaint = {
      id: `comp-${Date.now()}`,
      status: 'SUBMITTED',
      createdAt: new Date(),
      ...complaintData,
    };
    this.data.complaints.unshift(newComplaint);
    return newComplaint;
  }

  getComplaints(projectId?: string) {
    if (projectId) {
      return this.data.complaints.filter((c) => c.projectId === projectId);
    }
    return this.data.complaints;
  }

  // Blockchain Transactions
  createBlockchainTx(txData: any) {
    const newTx = {
      id: `tx-${Date.now()}`,
      status: 'CONFIRMED',
      createdAt: new Date(),
      ...txData,
    };
    this.data.blockchainTxs.push(newTx);
    return newTx;
  }

  findBlockchainTx(txHash: string) {
    return this.data.blockchainTxs.find((t) => t.txHash.toLowerCase() === txHash.toLowerCase());
  }
}

export const dbStore = new ResilientDbStore();
