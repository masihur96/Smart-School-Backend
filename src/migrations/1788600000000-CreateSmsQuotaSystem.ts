import {
  MigrationInterface,
  QueryRunner,
  Table,
  TableIndex,
  TableColumn,
} from 'typeorm';

export class CreateSmsQuotaSystem1788600000000 implements MigrationInterface {
  name = 'CreateSmsQuotaSystem1788600000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // 1. Table: school_sms_quotas
    await queryRunner.createTable(
      new Table({
        name: 'school_sms_quotas',
        columns: [
          {
            name: 'id',
            type: 'uuid',
            isPrimary: true,
            generationStrategy: 'uuid',
            default: 'uuid_generate_v4()',
          },
          {
            name: 'schoolId',
            type: 'uuid',
            isNullable: false,
          },
          {
            name: 'balance',
            type: 'int',
            default: 0,
          },
          {
            name: 'totalPurchased',
            type: 'int',
            default: 0,
          },
          {
            name: 'totalAllocated',
            type: 'int',
            default: 0,
          },
          {
            name: 'totalUsed',
            type: 'int',
            default: 0,
          },
          {
            name: 'isEnabled',
            type: 'boolean',
            default: true,
          },
          {
            name: 'lowBalanceThreshold',
            type: 'int',
            default: 50,
          },
          {
            name: 'createdAt',
            type: 'timestamptz',
            default: 'now()',
          },
          {
            name: 'updatedAt',
            type: 'timestamptz',
            default: 'now()',
          },
        ],
      }),
      true,
    );

    await queryRunner.createIndex(
      'school_sms_quotas',
      new TableIndex({
        name: 'IDX_school_sms_quotas_schoolId',
        columnNames: ['schoolId'],
        isUnique: true,
      }),
    );

    // 2. Table: sms_quota_transactions
    await queryRunner.createTable(
      new Table({
        name: 'sms_quota_transactions',
        columns: [
          {
            name: 'id',
            type: 'uuid',
            isPrimary: true,
            generationStrategy: 'uuid',
            default: 'uuid_generate_v4()',
          },
          {
            name: 'schoolId',
            type: 'uuid',
            isNullable: false,
          },
          {
            name: 'type',
            type: 'varchar',
            length: '30',
          },
          {
            name: 'amount',
            type: 'int',
          },
          {
            name: 'previousBalance',
            type: 'int',
          },
          {
            name: 'newBalance',
            type: 'int',
          },
          {
            name: 'referenceId',
            type: 'varchar',
            length: '255',
            isNullable: true,
          },
          {
            name: 'description',
            type: 'text',
            isNullable: true,
          },
          {
            name: 'performedById',
            type: 'uuid',
            isNullable: true,
          },
          {
            name: 'createdAt',
            type: 'timestamptz',
            default: 'now()',
          },
        ],
      }),
      true,
    );

    await queryRunner.createIndex(
      'sms_quota_transactions',
      new TableIndex({
        name: 'IDX_sms_quota_transactions_schoolId',
        columnNames: ['schoolId'],
      }),
    );

    await queryRunner.createIndex(
      'sms_quota_transactions',
      new TableIndex({
        name: 'IDX_sms_quota_transactions_createdAt',
        columnNames: ['createdAt'],
      }),
    );

    // 3. Table: sms_packages
    await queryRunner.createTable(
      new Table({
        name: 'sms_packages',
        columns: [
          {
            name: 'id',
            type: 'uuid',
            isPrimary: true,
            generationStrategy: 'uuid',
            default: 'uuid_generate_v4()',
          },
          {
            name: 'name',
            type: 'varchar',
            length: '255',
          },
          {
            name: 'smsCount',
            type: 'int',
          },
          {
            name: 'price',
            type: 'decimal',
            precision: 10,
            scale: 2,
          },
          {
            name: 'perSmsRate',
            type: 'decimal',
            precision: 10,
            scale: 4,
            default: 0.0,
          },
          {
            name: 'description',
            type: 'text',
            isNullable: true,
          },
          {
            name: 'isActive',
            type: 'boolean',
            default: true,
          },
          {
            name: 'isPopular',
            type: 'boolean',
            default: false,
          },
          {
            name: 'createdAt',
            type: 'timestamptz',
            default: 'now()',
          },
          {
            name: 'updatedAt',
            type: 'timestamptz',
            default: 'now()',
          },
        ],
      }),
      true,
    );

    // 4. Table: sms_purchases
    await queryRunner.createTable(
      new Table({
        name: 'sms_purchases',
        columns: [
          {
            name: 'id',
            type: 'uuid',
            isPrimary: true,
            generationStrategy: 'uuid',
            default: 'uuid_generate_v4()',
          },
          {
            name: 'schoolId',
            type: 'uuid',
            isNullable: false,
          },
          {
            name: 'packageId',
            type: 'uuid',
            isNullable: true,
          },
          {
            name: 'smsCount',
            type: 'int',
          },
          {
            name: 'amount',
            type: 'decimal',
            precision: 10,
            scale: 2,
          },
          {
            name: 'paymentMethod',
            type: 'varchar',
            length: '50',
            default: "'WALLET'",
          },
          {
            name: 'transactionId',
            type: 'varchar',
            length: '255',
            isNullable: true,
          },
          {
            name: 'status',
            type: 'varchar',
            length: '30',
            default: "'PENDING'",
          },
          {
            name: 'paymentDetails',
            type: 'jsonb',
            isNullable: true,
          },
          {
            name: 'approvedById',
            type: 'uuid',
            isNullable: true,
          },
          {
            name: 'notes',
            type: 'text',
            isNullable: true,
          },
          {
            name: 'createdAt',
            type: 'timestamptz',
            default: 'now()',
          },
          {
            name: 'updatedAt',
            type: 'timestamptz',
            default: 'now()',
          },
        ],
      }),
      true,
    );

    await queryRunner.createIndex(
      'sms_purchases',
      new TableIndex({
        name: 'IDX_sms_purchases_schoolId',
        columnNames: ['schoolId'],
      }),
    );

    // 5. Add columns to sms_logs if missing
    const hasSmsLogs = await queryRunner.hasTable('sms_logs');
    if (hasSmsLogs) {
      const table = await queryRunner.getTable('sms_logs');
      if (table && !table.findColumnByName('smsParts')) {
        await queryRunner.addColumn(
          'sms_logs',
          new TableColumn({
            name: 'smsParts',
            type: 'int',
            default: 1,
          }),
        );
      }
      if (table && !table.findColumnByName('creditsDeducted')) {
        await queryRunner.addColumn(
          'sms_logs',
          new TableColumn({
            name: 'creditsDeducted',
            type: 'int',
            default: 1,
          }),
        );
      }
    }

    // 6. Seed initial standard SMS packages
    await queryRunner.query(`
      INSERT INTO sms_packages ("name", "smsCount", "price", "perSmsRate", "description", "isActive", "isPopular")
      VALUES
        ('Starter Bundle', 500, 250.00, 0.5000, 'Entry pack for short school announcements', true, false),
        ('Standard Bundle', 1000, 450.00, 0.4500, 'Most popular package for recurring school campaigns', true, true),
        ('Growth Bundle', 2500, 1000.00, 0.4000, 'Suitable for midterm & examination result notices', true, false),
        ('Bulk Bundle', 5000, 1800.00, 0.3600, 'Discounted package for large institutions', true, false),
        ('Enterprise Bundle', 10000, 3200.00, 0.3200, 'Maximum savings for high-frequency messaging', true, false);
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const hasSmsLogs = await queryRunner.hasTable('sms_logs');
    if (hasSmsLogs) {
      const table = await queryRunner.getTable('sms_logs');
      if (table?.findColumnByName('creditsDeducted')) {
        await queryRunner.dropColumn('sms_logs', 'creditsDeducted');
      }
      if (table?.findColumnByName('smsParts')) {
        await queryRunner.dropColumn('sms_logs', 'smsParts');
      }
    }

    await queryRunner.dropTable('sms_purchases', true);
    await queryRunner.dropTable('sms_packages', true);
    await queryRunner.dropTable('sms_quota_transactions', true);
    await queryRunner.dropTable('school_sms_quotas', true);
  }
}
