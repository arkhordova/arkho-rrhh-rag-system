#!/usr/bin/env node
import 'source-map-support/register';
import * as cdk from 'aws-cdk-lib';
import { TalentoHumanoCoreStack } from '../lib/talentohumano-core-stack';

const app = new cdk.App();

new TalentoHumanoCoreStack(app, 'TalentoHumanoCore', {
  env: {
    account: process.env.CDK_DEFAULT_ACCOUNT,
    region: process.env.CDK_DEFAULT_REGION,
  },
  description:
    'ARKHO Talento Humano - Stack core del asistente RAG de RRHH (storage, vector store, ingest, chat)',
  environment: process.env.ENVIRONMENT ?? 'dev',
  corsAllowedOrigins: process.env.CORS_ALLOWED_ORIGINS?.split(',')
    .map((origin) => origin.trim())
    .filter((origin) => origin.length > 0),
});

app.synth();
