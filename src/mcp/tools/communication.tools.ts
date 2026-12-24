import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { ChatService } from '../../chat/chat.service';
import { RequestComplaintsService } from '../../request-complaints/request-complaints.service';
import {
  RequestComplaintCategory,
  RequestComplaintPriority,
  RequestComplaintStatus,
  RequestComplaintType,
} from '../../request-complaints/entities/request-complaint.entity';
import { NotificationsService } from '../../notifications/notifications.service';
import { SmsService } from '../../sms/sms.service';
import { SmsQuotaService } from '../../sms/sms-quota.service';
import { McpAuthContext } from '../mcp.types';
import {
  ADMIN_ONLY_ROLES,
  ADMIN_TEACHER_ROLES,
  ALL_SCHOOL_ROLES,
  McpToolHelper,
  READ_ONLY_ANNOTATIONS,
  UPDATE_ANNOTATIONS,
  WRITE_ANNOTATIONS,
} from './mcp-tool-helpers';

export interface CommunicationDeps {
  chatService: ChatService;
  requestComplaintsService: RequestComplaintsService;
  notificationsService: NotificationsService;
  smsService: SmsService;
  smsQuotaService: SmsQuotaService;
}

export function registerCommunicationTools(
  server: McpServer,
  auth: McpAuthContext,
  helper: McpToolHelper,
  deps: CommunicationDeps,
): void {
  // 1. Get Chat Contacts (All)
  helper.registerRoleTool(
    server,
    auth,
    ALL_SCHOOL_ROLES,
    'get_chat_contacts',
    {
      title: 'Get Chat Contacts',
      description: 'List available chat contacts (teachers, students, admins) you are permitted to message.',
      inputSchema: {
        search: z.string().optional(),
        schoolId: z.string().optional(),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ search, schoolId }) => {
      const user = helper.toCurrentUser(auth, schoolId);
      const contacts = await deps.chatService.getContacts(user, { search } as any);
      return helper.ok(`Loaded chat contacts.`, contacts);
    },
  );

  // 2. List Chat Conversations (All)
  helper.registerRoleTool(
    server,
    auth,
    ALL_SCHOOL_ROLES,
    'list_chat_conversations',
    {
      title: 'List Chat Conversations',
      description: 'List your active chat conversations and unread message count.',
      inputSchema: {
        schoolId: z.string().optional(),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ schoolId }) => {
      const user = helper.toCurrentUser(auth, schoolId);
      const [conversations, unread] = await Promise.all([
        deps.chatService.getUserConversations(user),
        deps.chatService.getUnreadCount(user),
      ]);
      return helper.ok(`Loaded conversations.`, { conversations, unread });
    },
  );

  // 3. Get Chat Messages (All)
  helper.registerRoleTool(
    server,
    auth,
    ALL_SCHOOL_ROLES,
    'get_chat_messages',
    {
      title: 'Get Conversation Messages',
      description: 'Fetch messages in a specific chat conversation.',
      inputSchema: {
        conversationId: z.string().describe('Conversation ID'),
        page: z.number().int().min(1).default(1),
        limit: z.number().int().min(1).max(100).default(30),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ conversationId, page, limit }) => {
      const user = helper.toCurrentUser(auth);
      const messages = await deps.chatService.getConversationMessages(
        conversationId,
        user,
        { page: page ?? 1, limit: limit ?? 30 } as any,
      );
      return helper.ok(`Loaded messages for conversation ${conversationId}.`, messages);
    },
  );

  // 4. Send Chat Message (All)
  helper.registerRoleTool(
    server,
    auth,
    ALL_SCHOOL_ROLES,
    'send_chat_message',
    {
      title: 'Send Chat Message',
      description:
        'Send a chat message to an existing conversationId or directly to a recipientId.',
      inputSchema: {
        content: z.string().min(1).describe('Message text'),
        conversationId: z.string().optional().describe('Existing conversation ID'),
        recipientId: z.string().optional().describe('Recipient user ID (if starting/direct messaging)'),
        schoolId: z.string().optional(),
      },
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ content, conversationId, recipientId, schoolId }) => {
      const user = helper.toCurrentUser(auth, schoolId);
      const msg = await deps.chatService.sendMessage(user, {
        content,
        conversationId,
        recipientId,
      } as any);
      return helper.ok(`Sent chat message.`, msg);
    },
  );

  // 5. Mark Chat Read (All)
  helper.registerRoleTool(
    server,
    auth,
    ALL_SCHOOL_ROLES,
    'mark_chat_read',
    {
      title: 'Mark Conversation as Read',
      description: 'Mark all messages in a conversation as read.',
      inputSchema: {
        conversationId: z.string().describe('Conversation ID'),
      },
      annotations: UPDATE_ANNOTATIONS,
    },
    async ({ conversationId }) => {
      const res = await deps.chatService.markAsRead(conversationId, auth.userId);
      return helper.ok(`Marked conversation ${conversationId} as read.`, res);
    },
  );

  // 6. List Request / Complaints (All)
  helper.registerRoleTool(
    server,
    auth,
    ALL_SCHOOL_ROLES,
    'list_request_complaints',
    {
      title: 'List Requests & Complaints',
      description: 'List requests and complaints visible to your role, plus summary stats.',
      inputSchema: {
        status: z.nativeEnum(RequestComplaintStatus).optional(),
        type: z.nativeEnum(RequestComplaintType).optional(),
        priority: z.nativeEnum(RequestComplaintPriority).optional(),
        category: z.nativeEnum(RequestComplaintCategory).optional(),
        page: z.number().int().min(1).default(1),
        limit: z.number().int().min(1).max(50).default(20),
        schoolId: z.string().optional(),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ schoolId, ...filters }) => {
      const user = helper.toCurrentUser(auth, schoolId);
      const list = await deps.requestComplaintsService.findAll(filters as any, user);
      return helper.ok(`Loaded requests/complaints.`, list);
    },
  );

  // 7. Create Request / Complaint (All)
  helper.registerRoleTool(
    server,
    auth,
    ALL_SCHOOL_ROLES,
    'create_request_complaint',
    {
      title: 'Submit Request or Complaint',
      description: 'Submit a new request (e.g. leave, certificate) or complaint.',
      inputSchema: {
        title: z.string().min(1),
        description: z.string().min(1),
        type: z.nativeEnum(RequestComplaintType).default(RequestComplaintType.REQUEST),
        category: z.nativeEnum(RequestComplaintCategory).optional(),
        priority: z.nativeEnum(RequestComplaintPriority).optional(),
        recipientId: z.string().optional().describe('Optional target recipient user ID'),
        schoolId: z.string().optional(),
      },
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ schoolId, ...dto }) => {
      const user = helper.toCurrentUser(auth, schoolId);
      const created = await deps.requestComplaintsService.create(dto as any, user);
      return helper.ok(`Submitted ${dto.type}: "${dto.title}".`, created);
    },
  );

  // 8. Update Request / Complaint Status (Admin, Teacher)
  helper.registerRoleTool(
    server,
    auth,
    ADMIN_TEACHER_ROLES,
    'update_request_complaint_status',
    {
      title: 'Update Request/Complaint Status',
      description: 'Update status or resolution note of a request/complaint (Admin and Teacher).',
      inputSchema: {
        id: z.string().describe('Request/Complaint ID'),
        status: z.nativeEnum(RequestComplaintStatus),
        adminNote: z.string().optional(),
        schoolId: z.string().optional(),
      },
      annotations: UPDATE_ANNOTATIONS,
    },
    async ({ id, status, adminNote, schoolId }) => {
      const user = helper.toCurrentUser(auth, schoolId);
      const updated = await deps.requestComplaintsService.updateStatus(
        id,
        { status, adminNote } as any,
        user,
      );
      return helper.ok(`Updated request/complaint ${id} to ${status}.`, updated);
    },
  );

  // 9. Add Comment to Request / Complaint (All)
  helper.registerRoleTool(
    server,
    auth,
    ALL_SCHOOL_ROLES,
    'add_request_complaint_comment',
    {
      title: 'Comment on Request/Complaint',
      description: 'Add a reply/comment to an existing request or complaint.',
      inputSchema: {
        id: z.string().describe('Request/Complaint ID'),
        comment: z.string().min(1),
        schoolId: z.string().optional(),
      },
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ id, comment, schoolId }) => {
      const user = helper.toCurrentUser(auth, schoolId);
      const added = await deps.requestComplaintsService.addComment(
        id,
        { content: comment, comment } as any,
        user,
      );
      return helper.ok(`Added comment to request/complaint ${id}.`, added);
    },
  );

  // 10. List Notifications (All)
  helper.registerRoleTool(
    server,
    auth,
    ALL_SCHOOL_ROLES,
    'list_notifications',
    {
      title: 'List My Notifications',
      description: 'Get recent push/in-app notifications for the authenticated user.',
      inputSchema: {},
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async () => {
      const items = await deps.notificationsService.getUserNotifications(auth.userId);
      return helper.ok(`Found ${items.length} notification(s).`, items.slice(0, 50));
    },
  );

  // 11. Mark Notification Read (All)
  helper.registerRoleTool(
    server,
    auth,
    ALL_SCHOOL_ROLES,
    'mark_notification_read',
    {
      title: 'Mark Notification as Read',
      description: 'Mark a notification as read.',
      inputSchema: {
        id: z.string().describe('Notification ID'),
      },
      annotations: UPDATE_ANNOTATIONS,
    },
    async ({ id }) => {
      const res = await deps.notificationsService.markAsRead(id, auth.userId);
      return helper.ok(`Marked notification ${id} as read.`, res);
    },
  );

  // 12. Send Notification (Admin, Teacher)
  helper.registerRoleTool(
    server,
    auth,
    ADMIN_TEACHER_ROLES,
    'send_notification',
    {
      title: 'Send Push/In-App Notification',
      description: 'Send a notification to a specific user or topic/role/class (Admin and Teacher).',
      inputSchema: {
        title: z.string().min(1),
        body: z.string().min(1),
        userId: z.string().optional().describe('Target user ID'),
        targetRole: z.string().optional().describe('Target role (e.g. student, teacher)'),
        classId: z.string().optional().describe('Target class ID'),
        schoolId: z.string().optional(),
      },
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ title, body, userId, targetRole, classId, schoolId }) => {
      const targetSchoolId = helper.resolveSchoolId(auth, schoolId);
      const receiverUuid = userId ?? (targetRole || classId || targetSchoolId);
      const res = await deps.notificationsService.sendNotification(
        receiverUuid,
        title,
        body,
        { targetRole, classId, schoolId: targetSchoolId },
      );
      return helper.ok(`Sent notification "${title}".`, res);
    },
  );

  // 13. Get SMS Quota & Balance (Admin)
  helper.registerRoleTool(
    server,
    auth,
    ADMIN_ONLY_ROLES,
    'get_sms_quota_and_balance',
    {
      title: 'Get SMS Quota & Packages',
      description: 'Get school SMS quota status and available SMS packages (Admin only).',
      inputSchema: {
        schoolId: z.string().optional(),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ schoolId }) => {
      const targetSchoolId = helper.resolveSchoolId(auth, schoolId);
      const [quota, packages] = await Promise.all([
        deps.smsQuotaService.getSchoolQuotaSummary(targetSchoolId),
        deps.smsQuotaService.getPackages(true),
      ]);
      return helper.ok(`Loaded SMS quota and ${packages.length} active package(s).`, {
        quota,
        packages,
      });
    },
  );

  // 14. Send SMS (Admin)
  helper.registerRoleTool(
    server,
    auth,
    ADMIN_ONLY_ROLES,
    'send_sms',
    {
      title: 'Send Bulk or Targeted SMS',
      description: 'Send SMS to phone numbers or targeted students/classes/teachers (Admin only).',
      inputSchema: {
        message: z.string().min(1),
        phoneNumbers: z.array(z.string()).optional().describe('Explicit phone numbers'),
        targetType: z.string().optional().describe('Targeted audience type if not using phoneNumbers'),
        classId: z.string().optional(),
        sectionId: z.string().optional(),
        schoolId: z.string().optional(),
      },
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ message, phoneNumbers, targetType, classId, sectionId, schoolId }) => {
      const user = helper.toCurrentUser(auth, schoolId);
      if (phoneNumbers && phoneNumbers.length > 0) {
        const res = await deps.smsService.sendBulkSms({ message, to: phoneNumbers } as any, user);
        return helper.ok(`Sent bulk SMS to ${phoneNumbers.length} recipient(s).`, res);
      }
      const res = await deps.smsService.sendTargetedBulkSms(
        { message, targetType, classId, sectionId } as any,
        user,
      );
      return helper.ok(`Sent targeted SMS.`, res);
    },
  );

  // 15. Get SMS Logs (Admin)
  helper.registerRoleTool(
    server,
    auth,
    ADMIN_ONLY_ROLES,
    'get_sms_logs',
    {
      title: 'Get SMS Delivery Logs',
      description: 'Search SMS sending logs for the school (Admin only).',
      inputSchema: {
        page: z.number().int().min(1).default(1),
        limit: z.number().int().min(1).max(50).default(20),
        status: z.string().optional(),
        schoolId: z.string().optional(),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ page, limit, status, schoolId }) => {
      const user = helper.toCurrentUser(auth, schoolId);
      const logs = await deps.smsService.getLogs({ page, limit, status } as any, user);
      return helper.ok(`Loaded SMS logs.`, logs);
    },
  );
}
