import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { UserRole } from '../../users/entities/user.entity';
import { FeesService } from '../../fees/fees.service';
import { FeeStatus, PaymentMode } from '../../fees/entities/fee-invoice.entity';
import { FeeFrequency, FeeType } from '../../fees/entities/fee-structure.entity';
import { FeePaymentMethod } from '../../fees/entities/fee-payment.entity';
import { WalletService } from '../../wallet/wallet.service';
import { PaymentMethod, WalletTransactionType } from '../../wallet/entities/wallet-transaction.entity';
import { McpAuthContext } from '../mcp.types';
import {
  ADMIN_ONLY_ROLES,
  McpToolHelper,
  READ_ONLY_ANNOTATIONS,
  UPDATE_ANNOTATIONS,
  WRITE_ANNOTATIONS,
} from './mcp-tool-helpers';

const FEE_ACCESS_ROLES: UserRole[] = [
  UserRole.ADMIN,
  UserRole.STUDENT,
  UserRole.SUPER_ADMIN,
];

export function registerFeesWalletTools(
  server: McpServer,
  auth: McpAuthContext,
  helper: McpToolHelper,
  deps: {
    feesService: FeesService;
    walletService: WalletService;
  },
): void {
  // 1. Get Fee Statistics / Student Fee History
  helper.registerRoleTool(
    server,
    auth,
    FEE_ACCESS_ROLES,
    'get_fee_statistics',
    {
      title: 'Get Fee Collection Statistics',
      description:
        'Get school fee collection summary (Admin) or personal fee history (Student).',
      inputSchema: {
        schoolId: z.string().optional().describe('Optional schoolId (superadmin only)'),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ schoolId }) => {
      const targetUser = helper.toCurrentUser(auth, schoolId);
      if (auth.role === UserRole.STUDENT) {
        const history = await deps.feesService.getStudentFeeHistory(auth.userId, targetUser);
        return helper.ok('Loaded your personal fee summary.', history);
      }
      const stats = await deps.feesService.getStats(targetUser);
      return helper.ok(
        `Fee collection rate is ${stats.collectionRate}% (Collected: ${stats.totalCollected}, Due: ${stats.totalDue}, Overdue: ${stats.totalOverdue}).`,
        stats,
      );
    },
  );

  // 2. Get Fee Invoices
  helper.registerRoleTool(
    server,
    auth,
    FEE_ACCESS_ROLES,
    'get_fee_invoices',
    {
      title: 'Search Fee Invoices',
      description:
        'Search fee invoices by status (PAID, UNPAID, PARTIALLY_PAID), student name/roll/ID, month, year, or fee type.',
      inputSchema: {
        status: z.nativeEnum(FeeStatus).optional().describe('Invoice status: PAID, UNPAID, PARTIALLY_PAID'),
        studentId: z.string().optional().describe('Filter by student ID'),
        search: z.string().optional().describe('Search by student name, roll number, or invoice number'),
        month: z.number().int().min(1).max(12).optional().describe('Filter by billing month (1-12)'),
        year: z.number().int().min(2020).max(2100).optional().describe('Filter by billing year'),
        page: z.number().int().min(1).default(1),
        limit: z.number().int().min(1).max(50).default(20),
        schoolId: z.string().optional().describe('Optional schoolId (superadmin only)'),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ status, studentId, search, month, year, page, limit, schoolId }) => {
      const targetUser = helper.toCurrentUser(auth, schoolId);
      const result = await deps.feesService.findAllInvoices(
        { status, studentId, search, month, year, page, limit } as any,
        targetUser,
      );
      return helper.ok(
        `Found ${result.total} fee invoice(s) (showing ${result.data.length}).`,
        result,
      );
    },
  );

  // 3. Get Fee Invoice Detail / Printable Invoice
  helper.registerRoleTool(
    server,
    auth,
    FEE_ACCESS_ROLES,
    'get_fee_invoice_detail',
    {
      title: 'Get Fee Invoice Details',
      description: 'Get full invoice details and payment breakdown for a specific invoice ID.',
      inputSchema: {
        invoiceId: z.string().describe('Fee Invoice ID'),
        printable: z.boolean().default(false).describe('Return printable receipt view if true'),
        schoolId: z.string().optional(),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ invoiceId, printable, schoolId }) => {
      const targetUser = helper.toCurrentUser(auth, schoolId);
      const data = printable
        ? await deps.feesService.getPrintableInvoice(invoiceId, targetUser)
        : await deps.feesService.findInvoiceById(invoiceId, targetUser);
      return helper.ok(`Loaded invoice ${invoiceId}.`, data);
    },
  );

  // 4. Get Fee Structures (Admin)
  helper.registerRoleTool(
    server,
    auth,
    ADMIN_ONLY_ROLES,
    'get_fee_structures',
    {
      title: 'List Fee Structures',
      description: 'List all fee structures/templates in the school (Admin only).',
      inputSchema: {
        schoolId: z.string().optional(),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ schoolId }) => {
      const targetUser = helper.toCurrentUser(auth, schoolId);
      const structures = await deps.feesService.findAllStructures(targetUser);
      return helper.ok(`Found ${structures.length} fee structure(s).`, structures);
    },
  );

  // 5. Create Fee Structure (Admin)
  helper.registerRoleTool(
    server,
    auth,
    ADMIN_ONLY_ROLES,
    'create_fee_structure',
    {
      title: 'Create Fee Structure',
      description: 'Create a reusable fee structure template (Admin only).',
      inputSchema: {
        name: z.string().min(1),
        feeType: z.nativeEnum(FeeType),
        amount: z.number().min(0),
        description: z.string().optional(),
        frequency: z.nativeEnum(FeeFrequency).optional(),
        applicableClassIds: z.array(z.string()).optional(),
        schoolId: z.string().optional(),
      },
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ schoolId, ...dto }) => {
      const targetUser = helper.toCurrentUser(auth, schoolId);
      const created = await deps.feesService.createStructure(dto as any, targetUser);
      return helper.ok(`Created fee structure "${dto.name}".`, created);
    },
  );

  // 6. Update Fee Structure (Admin)
  helper.registerRoleTool(
    server,
    auth,
    ADMIN_ONLY_ROLES,
    'update_fee_structure',
    {
      title: 'Update Fee Structure',
      description: 'Update an existing fee structure (Admin only).',
      inputSchema: {
        id: z.string().describe('Fee structure ID'),
        name: z.string().optional(),
        feeType: z.nativeEnum(FeeType).optional(),
        amount: z.number().min(0).optional(),
        description: z.string().optional(),
        frequency: z.nativeEnum(FeeFrequency).optional(),
        applicableClassIds: z.array(z.string()).optional(),
      },
      annotations: UPDATE_ANNOTATIONS,
    },
    async ({ id, ...dto }) => {
      const targetUser = helper.toCurrentUser(auth);
      const updated = await deps.feesService.updateStructure(id, dto as any, targetUser);
      return helper.ok(`Updated fee structure ${id}.`, updated);
    },
  );

  // 7. Get Fee Settings (Admin)
  helper.registerRoleTool(
    server,
    auth,
    ADMIN_ONLY_ROLES,
    'get_fee_settings',
    {
      title: 'Get Fee Payment Settings',
      description: 'Get school fee payment configuration and bank/mobile payment details (Admin only).',
      inputSchema: {
        schoolId: z.string().optional(),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ schoolId }) => {
      const targetUser = helper.toCurrentUser(auth, schoolId);
      const settings = await deps.feesService.getFeeSetting(targetUser);
      return helper.ok('Loaded fee settings.', settings);
    },
  );

  // 8. Update Fee Settings (Admin)
  helper.registerRoleTool(
    server,
    auth,
    ADMIN_ONLY_ROLES,
    'update_fee_settings',
    {
      title: 'Update Fee Payment Settings',
      description: 'Update school fee payment configuration (Admin only).',
      inputSchema: {
        defaultPaymentMode: z.nativeEnum(PaymentMode).optional(),
        personalPaymentInfo: z.record(z.string(), z.any()).optional(),
        schoolCarePaymentInfo: z.record(z.string(), z.any()).optional(),
        schoolId: z.string().optional(),
      },
      annotations: UPDATE_ANNOTATIONS,
    },
    async ({ schoolId, ...dto }) => {
      const targetUser = helper.toCurrentUser(auth, schoolId);
      const updated = await deps.feesService.updateFeeSetting(dto as any, targetUser);
      return helper.ok('Updated fee settings.', updated);
    },
  );

  // 9. Generate Fee Invoices (Admin)
  helper.registerRoleTool(
    server,
    auth,
    ADMIN_ONLY_ROLES,
    'generate_fee_invoices',
    {
      title: 'Generate Fee Invoices',
      description: 'Generate fee invoices for a class, section, student, or list of students (Admin only).',
      inputSchema: {
        title: z.string().min(1).describe('Invoice title (e.g. "Monthly Tuition - Dec 2026")'),
        feeType: z.nativeEnum(FeeType),
        amount: z.number().min(0),
        dueDate: z.string().describe('Due date (YYYY-MM-DD)'),
        classId: z.string().optional(),
        sectionId: z.string().optional(),
        studentId: z.string().optional(),
        studentIds: z.array(z.string()).optional(),
        month: z.number().int().min(1).max(12).optional(),
        year: z.number().int().min(2020).max(2100).optional(),
        description: z.string().optional(),
        schoolId: z.string().optional(),
      },
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ schoolId, ...dto }) => {
      const targetUser = helper.toCurrentUser(auth, schoolId);
      const res = await deps.feesService.generateFees(dto as any, targetUser);
      return helper.ok(`Generated fee invoices for "${dto.title}".`, res);
    },
  );

  // 10. Collect Fee Payment (Admin)
  helper.registerRoleTool(
    server,
    auth,
    ADMIN_ONLY_ROLES,
    'collect_fee_payment',
    {
      title: 'Collect Fee Payment',
      description: 'Record a full or partial payment against a fee invoice (Admin only).',
      inputSchema: {
        invoiceId: z.string().describe('Fee Invoice ID'),
        amount: z.number().positive().describe('Payment amount'),
        paymentMethod: z.nativeEnum(FeePaymentMethod).optional(),
        paymentMode: z.nativeEnum(PaymentMode).optional(),
        transactionId: z.string().optional(),
        notes: z.string().optional(),
        syncToWallet: z.boolean().optional(),
      },
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ invoiceId, ...dto }) => {
      const targetUser = helper.toCurrentUser(auth);
      const res = await deps.feesService.collectPayment(invoiceId, dto as any, targetUser);
      return helper.ok(`Collected payment of ${dto.amount} for invoice ${invoiceId}.`, res);
    },
  );

  // 11. Wallet Overview (Admin)
  helper.registerRoleTool(
    server,
    auth,
    ADMIN_ONLY_ROLES,
    'get_wallet_overview',
    {
      title: 'Get School Treasury Wallet Overview',
      description: 'Get school wallet balance, total income, total expenses, and recent transactions (Admin only).',
      inputSchema: {
        schoolId: z.string().optional(),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ schoolId }) => {
      const targetSchoolId = helper.resolveSchoolId(auth, schoolId);
      const overview = await deps.walletService.getWalletOverview(targetSchoolId);
      return helper.ok(`Loaded wallet overview for school ${targetSchoolId}.`, overview);
    },
  );

  // 12. Add Wallet Deposit / Income (Admin)
  helper.registerRoleTool(
    server,
    auth,
    ADMIN_ONLY_ROLES,
    'add_wallet_deposit',
    {
      title: 'Record Wallet Income / Deposit',
      description: 'Add money/income to the school treasury wallet (Admin only).',
      inputSchema: {
        amount: z.number().positive(),
        category: z.string().min(1),
        title: z.string().min(1),
        description: z.string().optional(),
        paymentMethod: z.nativeEnum(PaymentMethod).optional(),
        referenceId: z.string().optional(),
        transactionDate: z.string().optional(),
        schoolId: z.string().optional(),
      },
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ schoolId, ...dto }) => {
      const targetSchoolId = helper.resolveSchoolId(auth, schoolId);
      const adminUser = { id: auth.userId, name: auth.name, role: auth.role };
      const tx = await deps.walletService.addMoney(targetSchoolId, adminUser, dto as any);
      return helper.ok(`Recorded wallet deposit "${dto.title}" (${dto.amount}).`, tx);
    },
  );

  // 13. Add Wallet Expense (Admin)
  helper.registerRoleTool(
    server,
    auth,
    ADMIN_ONLY_ROLES,
    'add_wallet_expense',
    {
      title: 'Record Wallet Expense',
      description: 'Record an expense deduction from the school treasury wallet (Admin only).',
      inputSchema: {
        amount: z.number().positive(),
        category: z.string().min(1),
        title: z.string().min(1),
        description: z.string().optional(),
        paymentMethod: z.nativeEnum(PaymentMethod).optional(),
        referenceId: z.string().optional(),
        transactionDate: z.string().optional(),
        schoolId: z.string().optional(),
      },
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ schoolId, ...dto }) => {
      const targetSchoolId = helper.resolveSchoolId(auth, schoolId);
      const adminUser = { id: auth.userId, name: auth.name, role: auth.role };
      const tx = await deps.walletService.addExpense(targetSchoolId, adminUser, dto as any);
      return helper.ok(`Recorded wallet expense "${dto.title}" (${dto.amount}).`, tx);
    },
  );

  // 14. Get Wallet Transactions (Admin)
  helper.registerRoleTool(
    server,
    auth,
    ADMIN_ONLY_ROLES,
    'get_wallet_transactions',
    {
      title: 'List Wallet Transactions',
      description: 'Search and filter school wallet income/expense transactions (Admin only).',
      inputSchema: {
        type: z.nativeEnum(WalletTransactionType).optional(),
        category: z.string().optional(),
        search: z.string().optional(),
        startDate: z.string().optional(),
        endDate: z.string().optional(),
        page: z.number().int().min(1).default(1),
        limit: z.number().int().min(1).max(50).default(20),
        schoolId: z.string().optional(),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ schoolId, ...query }) => {
      const targetSchoolId = helper.resolveSchoolId(auth, schoolId);
      const res = await deps.walletService.getTransactions(targetSchoolId, query as any);
      return helper.ok(`Loaded wallet transactions.`, res);
    },
  );

  // 15. Get Wallet Analytics (Admin)
  helper.registerRoleTool(
    server,
    auth,
    ADMIN_ONLY_ROLES,
    'get_wallet_analytics',
    {
      title: 'Get Wallet Financial Analytics',
      description: 'Get wallet income vs expense analytics and category breakdowns (Admin only).',
      inputSchema: {
        startDate: z.string().optional(),
        endDate: z.string().optional(),
        period: z.string().optional(),
        schoolId: z.string().optional(),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ schoolId, ...query }) => {
      const targetSchoolId = helper.resolveSchoolId(auth, schoolId);
      const res = await deps.walletService.getAnalytics(targetSchoolId, query as any);
      return helper.ok(`Loaded wallet analytics.`, res);
    },
  );

  // 16. Update Wallet Transaction (Admin)
  helper.registerRoleTool(
    server,
    auth,
    ADMIN_ONLY_ROLES,
    'update_wallet_transaction',
    {
      title: 'Update Wallet Transaction',
      description: 'Update metadata of an existing wallet transaction (Admin only).',
      inputSchema: {
        id: z.string().describe('Transaction ID'),
        title: z.string().optional(),
        category: z.string().optional(),
        description: z.string().optional(),
        paymentMethod: z.nativeEnum(PaymentMethod).optional(),
        referenceId: z.string().optional(),
        schoolId: z.string().optional(),
      },
      annotations: UPDATE_ANNOTATIONS,
    },
    async ({ id, schoolId, ...dto }) => {
      const targetSchoolId = helper.resolveSchoolId(auth, schoolId);
      const updated = await deps.walletService.updateTransaction(id, targetSchoolId, dto as any);
      return helper.ok(`Updated wallet transaction ${id}.`, updated);
    },
  );
}
