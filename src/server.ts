import express, { Request, Response } from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import path from 'path';
import { PrismaClient } from '@prisma/client';
import { GoogleGenAI } from '@google/genai';
import { ClaimInputSchema, evaluateDentalClaim } from './eligibilityValidator';

dotenv.config();

const app = express();
const prisma = new PrismaClient();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, '../public')));

app.post('/api/parse-notes', async (req: Request, res: Response): Promise<void> => {
  try {
    const { rawText } = req.body;
    if (!rawText) {
      res.status(400).json({ error: 'rawText is required' });
      return;
    }

    if (process.env.GEMINI_API_KEY) {
      const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
      const prompt = `Extract dental insurance verification fields from this text and return ONLY valid JSON matching this exact schema:
      {
        "patientName": string,
        "subscriberId": string,
        "payerName": string,
        "isPolicyActive": boolean,
        "cdtCode": string,
        "estimatedCost": number,
        "remainingBenefit": number,
        "waitingPeriodMonths": number,
        "monthsEnrolled": number
      }
      Text: "${rawText}"`;

      const response = await ai.models.generateContent({
        model: 'gemini-2.5-flash',
        contents: prompt,
      });

      const cleaned = (response.text || '').replace(/```json|```/g, '').trim();
      const parsed = JSON.parse(cleaned);
      res.json({ source: 'gemini-ai', data: parsed });
      return;
    }

    res.json({
      source: 'demo-parser',
      data: {
        patientName: 'Sarah Jenkins',
        subscriberId: 'DD-994821-TX',
        payerName: 'Delta Dental PPO',
        isPolicyActive: !rawText.toLowerCase().includes('inactive'),
        cdtCode: (rawText.match(/D\d{4}/i)?.[0] || 'D2740').toUpperCase(),
        estimatedCost: 1200,
        remainingBenefit: 850,
        waitingPeriodMonths: 6,
        monthsEnrolled: 14,
      },
    });
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to parse notes', details: err.message });
  }
});

app.post('/api/verify', async (req: Request, res: Response): Promise<void> => {
  const startTime = Date.now();
  try {
    const parsedInput = ClaimInputSchema.safeParse(req.body);
    if (!parsedInput.success) {
      res.status(400).json({
        error: 'Schema Validation Failed',
        issues: parsedInput.error.flatten().fieldErrors,
      });
      return;
    }

    const input = parsedInput.data;
    const result = evaluateDentalClaim(input);
    const processingTimeMs = Date.now() - startTime;

    const savedRecord = await prisma.verificationRun.create({
      data: {
        patientName: input.patientName,
        subscriberId: input.subscriberId.toUpperCase(),
        payerName: input.payerName,
        cdtCode: input.cdtCode.toUpperCase(),
        estimatedCost: input.estimatedCost,
        remainingBenefit: input.remainingBenefit,
        status: result.status,
        patientPays: result.patientResponsibility,
        insurancePays: result.insurancePayout,
        failureReasons: result.flags,
        rawNotes: req.body.rawNotes || null,
        processingTimeMs,
      },
    });

    res.json({ validation: result, auditRecord: savedRecord });
  } catch (err: any) {
    res.status(500).json({ error: 'Verification failed', details: err.message });
  }
});

app.get('/api/logs', async (_req: Request, res: Response): Promise<void> => {
  try {
    const logs = await prisma.verificationRun.findMany({
      orderBy: { createdAt: 'desc' },
      take: 15,
    });
    res.json(logs);
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to fetch audit logs', details: err.message });
  }
});

app.listen(PORT, () => {
  console.log(`DentVerify AI running on http://localhost:${PORT}`);
});
