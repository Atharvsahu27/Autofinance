import type { Express } from "express";
import { createServer, type Server } from "http";
import { storage } from "./storage";
import { generateFinancialChatResponse } from "./openai";
import { insertChatMessageSchema } from "@shared/schema";
import multer from "multer";
import path from "path";
import fs from "fs";

// Configure multer for file uploads
const upload = multer({
  dest: 'uploads/',
  limits: {
    fileSize: 10 * 1024 * 1024, // 10MB limit
  },
  fileFilter: (req, file, cb) => {
    const allowedTypes = ['.pdf', '.txt', '.doc', '.docx', '.csv', '.xlsx'];
    const ext = path.extname(file.originalname).toLowerCase();
    if (allowedTypes.includes(ext)) {
      cb(null, true);
    } else {
      cb(new Error('Invalid file type. Only PDF, TXT, DOC, DOCX, CSV, and XLSX files are allowed.'));
    }
  }
});

// Ensure uploads directory exists
const uploadsDir = path.join(process.cwd(), 'uploads');
if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir, { recursive: true });
}

export async function registerRoutes(app: Express): Promise<Server> {
  // Financial metrics endpoints
  app.get("/api/metrics/:companyId", async (req, res) => {
    try {
      const { companyId } = req.params;
      const metrics = await storage.getFinancialMetrics(companyId);
      res.json(metrics);
    } catch (error) {
      res.status(500).json({ message: "Failed to fetch financial metrics" });
    }
  });

  // Scenarios endpoints
  app.get("/api/scenarios/:companyId", async (req, res) => {
    try {
      const { companyId } = req.params;
      const scenarios = await storage.getScenarios(companyId);
      res.json(scenarios);
    } catch (error) {
      res.status(500).json({ message: "Failed to fetch scenarios" });
    }
  });

  // Investment readiness endpoints
  app.get("/api/investment-readiness/:companyId", async (req, res) => {
    try {
      const { companyId } = req.params;
      const readiness = await storage.getInvestmentReadiness(companyId);
      if (!readiness) {
        return res.status(404).json({ message: "Investment readiness data not found" });
      }
      res.json(readiness);
    } catch (error) {
      res.status(500).json({ message: "Failed to fetch investment readiness" });
    }
  });

  // Dashboard summary endpoint
  app.get("/api/dashboard/:companyId", async (req, res) => {
    try {
      const { companyId } = req.params;
      const [metrics, scenarios, investmentReadiness] = await Promise.all([
        storage.getFinancialMetrics(companyId),
        storage.getScenarios(companyId),
        storage.getInvestmentReadiness(companyId)
      ]);

      const latestMetrics = metrics[metrics.length - 1];
      
      res.json({
        currentMetrics: latestMetrics,
        historicalMetrics: metrics,
        scenarios,
        investmentReadiness
      });
    } catch (error) {
      res.status(500).json({ message: "Failed to fetch dashboard data" });
    }
  });

  // Chat endpoints
  app.get("/api/chat/:companyId", async (req, res) => {
    try {
      const { companyId } = req.params;
      const messages = await storage.getChatMessages(companyId);
      res.json(messages);
    } catch (error) {
      res.status(500).json({ message: "Failed to fetch chat messages" });
    }
  });

  app.post("/api/chat/message", async (req, res) => {
    try {
      const messageData = insertChatMessageSchema.parse(req.body);
      const message = await storage.createChatMessage(messageData);
      res.json(message);
    } catch (error) {
      res.status(500).json({ message: "Failed to save chat message" });
    }
  });

  app.post("/api/chat", async (req, res) => {
    try {
      const { message, companyId } = req.body;
      
      if (!message || !companyId) {
        return res.status(400).json({ message: "Message and companyId are required" });
      }

      const response = await generateFinancialChatResponse({ message, companyId });
      res.json(response);
    } catch (error) {
      console.error("Chat API error:", error);
      res.status(500).json({ message: "Failed to generate AI response" });
    }
  });

  // RAG file upload endpoint
  app.post("/api/rag/upload", upload.array('files', 10), async (req, res) => {
    try {
      const { companyId } = req.body;
      const files = req.files as Express.Multer.File[];
      
      if (!companyId) {
        return res.status(400).json({ message: "CompanyId is required" });
      }

      if (!files || files.length === 0) {
        return res.status(400).json({ message: "No files uploaded" });
      }

      // Store file metadata in storage
      const fileMetadata = files.map(file => ({
        id: `${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
        originalName: file.originalname,
        filename: file.filename,
        path: file.path,
        size: file.size,
        mimetype: file.mimetype,
        companyId,
        uploadedAt: new Date().toISOString()
      }));

      // Save to storage (you might want to implement this in your storage module)
      for (const file of fileMetadata) {
        await storage.createRAGFile(file);
      }

      res.json({ 
        message: "Files uploaded successfully",
        files: fileMetadata.map(f => ({ id: f.id, name: f.originalName, size: f.size }))
      });
    } catch (error) {
      console.error("RAG upload error:", error);
      res.status(500).json({ message: "Failed to upload files" });
    }
  });

  // RAG context endpoint
  app.get("/api/rag/context/:companyId", async (req, res) => {
    try {
      const { companyId } = req.params;
      
      // Get RAG files for this company
      const ragFiles = await storage.getRAGFiles(companyId);
      
      if (ragFiles.length === 0) {
        return res.json({ summary: "" });
      }

      // Simple text extraction and summarization
      // In a real implementation, you'd use proper document processing
      const fileContents = [];
      for (const file of ragFiles) {
        try {
          const content = fs.readFileSync(file.path, 'utf8');
          fileContents.push(`File: ${file.originalName}\n${content.substring(0, 1000)}...`);
        } catch (error) {
          console.error(`Error reading file ${file.filename}:`, error);
        }
      }

      const summary = fileContents.join('\n\n');
      res.json({ summary });
    } catch (error) {
      console.error("RAG context error:", error);
      res.status(500).json({ message: "Failed to fetch RAG context" });
    }
  });

  // RAG files list endpoint
  app.get("/api/rag/files/:companyId", async (req, res) => {
    try {
      const { companyId } = req.params;
      const ragFiles = await storage.getRAGFiles(companyId);
      
      res.json(ragFiles.map(file => ({
        id: file.id,
        name: file.originalName,
        size: file.size,
        uploadedAt: file.uploadedAt
      })));
    } catch (error) {
      console.error("RAG files list error:", error);
      res.status(500).json({ message: "Failed to fetch RAG files" });
    }
  });

  // Delete RAG file endpoint
  app.delete("/api/rag/files/:fileId", async (req, res) => {
    try {
      const { fileId } = req.params;
      
      // Get file info
      const file = await storage.getRAGFile(fileId);
      if (!file) {
        return res.status(404).json({ message: "File not found" });
      }

      // Delete file from filesystem
      try {
        fs.unlinkSync(file.path);
      } catch (error) {
        console.error(`Error deleting file ${file.path}:`, error);
      }

      // Delete from storage
      await storage.deleteRAGFile(fileId);
      
      res.json({ message: "File deleted successfully" });
    } catch (error) {
      console.error("RAG file delete error:", error);
      res.status(500).json({ message: "Failed to delete file" });
    }
  });

  const httpServer = createServer(app);
  return httpServer;
}
