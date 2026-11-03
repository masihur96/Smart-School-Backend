import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  Index,
} from 'typeorm';

export enum SmsQuotaTransactionType {
  ALLOCATION = 'ALLOCATION', // Super admin manual credit or debit
  PURCHASE = 'PURCHASE',     // Quota bought via package
  USAGE = 'USAGE',           // Deducted for sent SMS campaigns
  REFUND = 'REFUND',         // Returned if SMS dispatch failed
}

@Entity('sms_quota_transactions')
@Index(['schoolId', 'createdAt'])
@Index(['schoolId', 'type'])
export class SmsQuotaTransaction {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @Column('uuid')
  schoolId: string;

  @Column({
    type: 'enum',
    enum: SmsQuotaTransactionType,
  })
  type: SmsQuotaTransactionType;

  @Column({ type: 'int' })
  amount: number; // Positive for credits added, negative for deductions

  @Column({ type: 'int' })
  previousBalance: number;

  @Column({ type: 'int' })
  newBalance: number;

  @Column({ nullable: true })
  referenceId: string; // Campaign ID, purchase ID, or transaction ID

  @Column({ type: 'text', nullable: true })
  description: string;

  @Column({ type: 'uuid', nullable: true })
  performedById: string;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
