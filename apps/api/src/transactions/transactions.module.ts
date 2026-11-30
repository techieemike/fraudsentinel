import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { TransactionsController } from './transactions.controller';
import { TransactionsService } from './transactions.service';
import { KafkaTransactionPublisher } from './kafka-transaction.publisher';
import { TRANSACTION_PUBLISHER, TransactionIngestionService } from './transaction-ingestion.service';
import { TransactionWorker } from './transaction-worker';
import { RiskThresholdsService } from './risk-thresholds.service';
import { SandboxAlertWorker } from './sandbox-alert-worker';
import { StreamMetrics } from './stream-metrics';
import { StreamOperationsService } from './stream-operations.service';
import { TransactionPublicationWorker } from './transaction-publication.worker';
import { SimulationController } from './simulation.controller';
import { SimulationService } from './simulation.service';
import { LiveTransactionsService } from './live-transactions.service';
import { TransactionAnalyticsService } from './transaction-analytics.service';
import { RulesModule } from '../rules/rules.module';

@Module({
  imports: [AuthModule, RulesModule],
  controllers: [TransactionsController,SimulationController],
  providers: [
    TransactionsService,
    SimulationService,
    LiveTransactionsService,
    TransactionAnalyticsService,
    TransactionIngestionService,
    TransactionPublicationWorker,
    TransactionWorker,
    RiskThresholdsService,
    SandboxAlertWorker,
    StreamMetrics,
    StreamOperationsService,
    { provide: TRANSACTION_PUBLISHER, useClass: KafkaTransactionPublisher },
  ],
  exports: [TransactionsService, TransactionIngestionService],
})
export class TransactionsModule {}
