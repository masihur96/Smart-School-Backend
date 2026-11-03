import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  Index,
  ManyToOne,
  JoinColumn,
} from 'typeorm';
import { SmsPackage } from './sms-package.entity';

export enum SmsPurchasePaymentMethod {
  WALLET = 'WALLET',
  MOBILE_BANKING = 'MOBILE_BANKING',
  BANK_TRANSFER = 'BANK_TRANSFER',
  ONLINE = 'ONLINE',
  CASH = 'CASH',
}

export enum SmsPurchaseStatus {
  PENDING = 'PENDING',
  COMPLETED = 'COMPLETED',
  FAILED = 'FAILED',
  REJECTED = 'REJECTED',
}

@Entity('sms_purchases')
@Index(['schoolId', 'createdAt'])
@Index(['schoolId', 'status'])
export class SmsPurchase {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @Column('uuid')
  schoolId: string;

  @Column({ type: 'uuid', nullable: true })
  packageId: string;

  @ManyToOne(() => SmsPackage, { nullable: true, eager: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'packageId' })
  package: SmsPackage;

  @Column({ type: 'int' })
  smsCount: number;

  @Column({
    type: 'decimal',
    precision: 10,
    scale: 2,
    transformer: {
      to: (value: number) => value,
      from: (value: string | number) => parseFloat(value as string) || 0,
    },
  })
  amount: number;

  @Column({
    type: 'enum',
    enum: SmsPurchasePaymentMethod,
    default: SmsPurchasePaymentMethod.WALLET,
  })
  paymentMethod: SmsPurchasePaymentMethod;

  @Column({ nullable: true })
  transactionId: string;

  @Column({
    type: 'enum',
    enum: SmsPurchaseStatus,
    default: SmsPurchaseStatus.PENDING,
  })
  status: SmsPurchaseStatus;

  @Column({ type: 'jsonb', nullable: true })
  paymentDetails: Record<string, any>;

  @Column({ type: 'uuid', nullable: true })
  approvedById: string;

  @Column({ type: 'text', nullable: true })
  notes: string;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
