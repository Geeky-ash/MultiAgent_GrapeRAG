"use client";

import { useEffect, useState } from "react";
import ReactMarkdown from "react-markdown";
import { UploadCloud, FileText, CheckCircle, Database, GitBranch, ShieldCheck, Activity } from "lucide-react";

interface SubgraphItem {
  subject: string;
  predicate: string;
  object: string;
  source?: string;
  weight?: number;
  triple_id?: string;
}

interface Message {
  role: "user" | "agent";
  content: string;
  subgraph?: SubgraphItem[];
  score?: number;
  method?: string;
}

export default function Home() {
  const [query, setQuery] = useState("");
  const [messages, setMessages] = useState<Message[]>([]);
  const [loading, setLoading] = useState(false);
  const [uploadedDocs, setUploadedDocs] = useState<string[]>([]);
  const [isUploading, setIsUploading] = useState(false);
  const [auditNode, setAuditNode] = useState<SubgraphItem | null>(null);

  const [documents, setDocuments] = useState<{name: string; text: string}[]>([]);
  const [weights, setWeights] = useState<Record<string, number>>({});
  const [notice, setNotice] = useState("");
  const [mode, setMode] = useState("Connecting");
  const [useGemini, setUseGemini] = useState(true);
  const hosted = mode === "Gemini demo" || mode === "Extractive demo";
  useEffect(() => {
    fetch("/api/health").then(res => res.json()).then(data => {
      setMode(data.mode === "gemini" ? "Gemini demo" : data.mode === "extractive" ? "Extractive demo" : "Gemini");
    }).catch(() => setMode("Offline"));
  }, []);

  const handleUpload = async (e?: React.ChangeEvent<HTMLInputElement>) => {
    if (e && !e.target.files?.length) return;
    setIsUploading(true);
    setNotice("");
    
    const formData = new FormData();
    try {
      if (e?.target.files) {
        Array.from(e.target.files).forEach(file => formData.append("files", file));
        e.target.value = "";
      } else {
        const sample = await fetch("/Sample_Resume.pdf");
        if (!sample.ok) throw new Error("Sample PDF unavailable");
        formData.append("files", await sample.blob(), "Sample_Resume.pdf");
      }
      const res = await fetch("/api/upload", {
        method: "POST",
        body: formData,
      });
      const data = await res.json();
      if (!res.ok) {
        setNotice(typeof data.detail === "string" ? data.detail : "Upload failed. Check the file size and format.");
        return;
      }
      if (data.documents) {
        setDocuments(data.documents);
        setQuery(e ? "" : "What skills does the candidate have?");
        setWeights({});
        setMessages([]);
        setAuditNode(null);
      }
      if (data.uploaded_docs) {
        setUploadedDocs(data.uploaded_docs);
      }
    } catch (err) {
      setNotice("Upload failed. Please try a smaller text PDF.");
    } finally {
      setIsUploading(false);
    }
  };

  const handleFeedback = async (subgraph: SubgraphItem[], isPositive: boolean) => {
    if (!subgraph.length) return;
    if (documents.length) {
      setWeights(prev => {
        const updated = {...prev};
        for (const {triple_id: id} of subgraph) {
          if (id) updated[id] = Math.max(0.1, Math.min(1, (prev[id] ?? 1) * (isPositive ? 1.2 : 0.5)));
        }
        return updated;
      });
      setNotice("Feedback applied for the next question in this tab.");
      return;
    }
    try {
      const res = await fetch("/api/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ subgraph, is_positive: isPositive }),
      });
      const data = await res.json();
      alert(data.message); // Simple notification that weight was adjusted
    } catch (err) {
      console.error(err);
    }
  };

  const handleQuery = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!query.trim() || loading || isUploading) return;

    const userMessage: Message = { role: "user", content: query };
    setMessages((prev) => [...prev, userMessage]);
    
    // Create an empty agent message to stream into
    const agentMessageId = Date.now();
    setMessages((prev) => [
      ...prev,
      { role: "agent", content: "", _id: agentMessageId, streamThoughts: [] } as any
    ]);
    
    setQuery("");
    setLoading(true);

    try {
      const res = await fetch("/api/chat_stream", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query: userMessage.content.trim(), documents, weights, use_gemini: mode === "Gemini demo" && useGemini }),
      });
      
      if (!res.ok) {
        throw new Error(`API Error: ${res.status}`);
      }

      let complete = false;
      const reader = res.body?.getReader();
      const decoder = new TextDecoder("utf-8");
      
      if (reader) {
        let done = false;
        let buffer = "";
        while (!done) {
          const { value, done: readerDone } = await reader.read();
          done = readerDone;
          if (value) {
            buffer += decoder.decode(value, { stream: true });
            const parts = buffer.split('\n\n');
            buffer = parts.pop() || "";
            for (const part of parts) {
              const line = part.trim();
              if (!line.startsWith('data: ')) continue;
              const dataStr = line.replace('data: ', '').trim();
              if (!dataStr) continue;
              try {
                const data = JSON.parse(dataStr);
                if (data.type === "done") complete = true;
                
                setMessages((prev) => prev.map((msg: any) => {
                  if (msg._id !== agentMessageId) return msg;
                  
                  if (data.type === "thought") {
                    const thoughts = msg.streamThoughts || [];
                    return { ...msg, streamThoughts: [...thoughts, { agent: data.agent, text: data.message }] };
                  } else if (data.type === "done") {
                    return { ...msg, content: data.answer, method: data.method, subgraph: data.subgraph, score: data.score, streamThoughts: [] };
                  }
                  return msg;
                }));
              } catch(e) {
                console.error("Failed to parse SSE JSON:", e);
              }
            }
          }
        }
      }
      if (!complete) throw new Error("Incomplete response");
    } catch (err) {
      setMessages((prev) => prev.map((msg: any) => 
        msg._id === agentMessageId ? { ...msg, streamThoughts: [], content: "Could not finish the query. Check your documents and connection, then try again." } : msg
      ));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-slate-900 font-sans flex flex-col md:flex-row overflow-hidden">
      
      {/* Sidebar - Knowledge Base */}
      <aside className="w-full md:w-80 bg-white border-r border-slate-200 flex flex-col md:h-screen shrink-0 shadow-[4px_0_24px_rgba(0,0,0,0.02)] z-10">
        <div className="p-6 border-b border-slate-100">
          <div className="flex items-center gap-3 mb-2">
            <div className="bg-blue-600 p-2 rounded-lg text-white">
              <Database size={20} />
            </div>
            <h1 className="text-xl font-bold tracking-tight text-slate-900">Adaptive RAG</h1>
          </div>
          <p className="text-xs text-slate-500 font-medium">Document intelligence workspace</p>
        </div>
        
        <div className="p-6 flex-1 overflow-y-auto">
          <h2 className="text-xs font-bold text-slate-400 uppercase tracking-wider mb-4 flex items-center gap-2">
            <FileText size={14} /> Knowledge Base
          </h2>
          
          <label className="flex items-center justify-center gap-2 bg-slate-50 border-2 border-dashed border-slate-300 rounded-xl p-4 cursor-pointer hover:bg-slate-100 hover:border-blue-400 transition-all group mb-6">
            <UploadCloud size={20} className="text-slate-400 group-hover:text-blue-500" />
            <span className="text-sm font-semibold text-slate-600 group-hover:text-blue-600">
              {isUploading ? "Extracting Graph..." : "Upload PDFs"}
            </span>
            <input type="file" multiple accept=".pdf" className="hidden" onChange={handleUpload} disabled={isUploading || loading} />
          </label>

          {hosted && <p className="text-xs leading-5 text-slate-500 mb-4">
            Choose up to 5 text PDFs together (3 MB total). New uploads replace this tab’s documents. Refresh to clear them. Use sample data only.
          </p>}
          {notice && <p role="status" className="text-sm text-blue-700 mb-4">{notice}</p>}
          <div className="space-y-2">
            {uploadedDocs.length === 0 ? (
              <div className="text-xs text-center text-slate-400 py-4 bg-slate-50 rounded-lg border border-slate-100">No documents ingested yet</div>
            ) : (
              uploadedDocs.map((doc, idx) => (
                <div key={idx} className="flex items-center gap-3 p-3 bg-white border border-slate-200 rounded-lg shadow-sm">
                  <CheckCircle size={16} className="text-emerald-500 shrink-0" />
                  <span className="text-sm font-medium text-slate-700 truncate">{doc}</span>
                </div>
              ))
            )}
          </div>
        </div>
        
        <div className="p-4 bg-slate-50 border-t border-slate-200 text-xs text-slate-500 flex justify-between items-center">
          <div className="flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-blue-500"></span> {mode}
          </div>
          <span className="font-mono">FastAPI</span>
        </div>
      </aside>

      {/* Main Chat Area */}
      <main className="min-w-0 flex-1 flex flex-col min-h-[65vh] md:h-screen relative">
        {/* Background Graphic */}
        <div className="absolute inset-0 opacity-[0.03] pointer-events-none" style={{ backgroundImage: 'radial-gradient(#3b82f6 1px, transparent 1px)', backgroundSize: '32px 32px' }}></div>
        
        <div className="flex-1 overflow-y-auto p-8 z-10 scroll-smooth">
          <div className="max-w-4xl mx-auto space-y-10">
            {messages.length === 0 && (
              <div className="h-full flex flex-col items-center justify-center text-slate-400 mt-6 md:mt-32 space-y-4">
                <div className="w-16 h-16 bg-slate-100 rounded-2xl flex items-center justify-center border border-slate-200">
                  <GitBranch size={32} className="text-slate-300" />
                </div>
                <h3 className="text-xl font-semibold text-slate-700">Ask a question about your PDFs</h3>
                <p className="text-sm text-center max-w-md">{documents.length ? "Ask about a detail in the text, then select a relationship to inspect its source." : "Upload a text PDF to explore its passages and the relationships between them."}</p>
                {hosted && !documents.length && (
                  <button type="button" disabled={isUploading} onClick={() => handleUpload()}
                    className="px-5 py-3 bg-blue-600 text-white font-semibold text-sm rounded-xl hover:bg-blue-700 disabled:opacity-50">
                    Try sample PDF
                  </button>
                )}
              </div>
            )}
            
            {messages.map((msg, idx) => (
              <div key={idx} className="animate-in fade-in slide-in-from-bottom-4 duration-500">
                {msg.role === "user" ? (
                  <div className="flex justify-end">
                    <div className="bg-slate-900 text-white rounded-2xl rounded-tr-sm px-6 py-4 max-w-[80%] shadow-md">
                      <p className="text-sm md:text-base">{msg.content}</p>
                    </div>
                  </div>
                ) : (
                    <div className="flex flex-col gap-4">
                    {/* Streaming Thoughts Monologue */}
                    {(msg as any).streamThoughts && (msg as any).streamThoughts.length > 0 && (
                      <div className="bg-slate-900 border border-slate-700 rounded-xl p-4 max-w-[95%] space-y-2 font-mono text-xs shadow-lg">
                        <div className="flex items-center gap-2 text-blue-400 font-bold mb-3 uppercase tracking-widest border-b border-slate-700 pb-2">
                          <Activity size={14} className="animate-pulse" /> Live Agent Monologue
                        </div>
                        {(msg as any).streamThoughts.map((thought: any, tIdx: number) => (
                          <div key={tIdx} className="animate-in fade-in slide-in-from-left-2 duration-300">
                            <span className="text-emerald-400 font-bold mr-2">[{thought.agent}]:</span>
                            <span className="text-slate-300">{thought.text}</span>
                          </div>
                        ))}
                        <div className="flex gap-2 items-center text-slate-500 pt-2">
                          <div className="w-3 h-3 border-2 border-blue-500 border-t-transparent rounded-full animate-spin"></div>
                          Processing Graph...
                        </div>
                      </div>
                    )}

                    {/* The Final Answer */}
                    {msg.method && <span className="text-xs font-semibold text-blue-700">{msg.method}</span>}
                    {msg.content && (
                      <div className="bg-white border border-slate-200 rounded-2xl rounded-tl-sm px-8 py-6 max-w-[95%] shadow-sm">
                        <div className="prose prose-slate prose-sm md:prose-base max-w-none">
                          {documents.length ? <p className="whitespace-pre-wrap break-words">{msg.content}</p> : <ReactMarkdown>{msg.content}</ReactMarkdown>}
                        </div>
                      </div>
                    )}
                    
                    {/* The Telemetry / Graph Trace */}
                    {(msg.subgraph && msg.subgraph.length > 0) && (
                      <div className="bg-slate-50 border border-slate-200 rounded-xl p-5 max-w-[95%] space-y-4 ml-6 shadow-inner">
                        <div className="flex flex-wrap gap-2 items-center justify-between">
                          <h4 className="text-xs font-bold text-slate-500 uppercase tracking-wider flex items-center gap-2">
                            <Activity size={14} /> Knowledge Extraction Trace
                          </h4>
                          <div className="flex items-center gap-3">
                            <div className="flex gap-1">
                              <button 
                                onClick={() => handleFeedback(msg.subgraph || [], true)}
                                className="p-1 hover:bg-emerald-100 text-slate-400 hover:text-emerald-600 rounded transition-colors"
                                title="Good Connection (Increase Weight)"
                              >
                                👍
                              </button>
                              <button 
                                onClick={() => handleFeedback(msg.subgraph || [], false)}
                                className="p-1 hover:bg-rose-100 text-slate-400 hover:text-rose-600 rounded transition-colors"
                                title="Hallucination (Slash Weight)"
                              >
                                👎
                              </button>
                            </div>
                            {msg.score !== undefined && (
                              <div className="flex items-center gap-2 bg-white px-3 py-1 rounded-full border border-slate-200 shadow-sm">
                                <ShieldCheck size={14} className={msg.score >= 0.75 ? "text-emerald-500" : "text-amber-500"} />
                                <span className="text-xs font-mono font-bold text-slate-700">Verification score: {msg.score.toFixed(2)}</span>
                              </div>
                            )}
                          </div>
                        </div>
                        
                        <div className="grid gap-2 overflow-auto">
                          {msg.subgraph.map((triplet, tIdx) => (
                            <div 
                              key={tIdx} 
                              onClick={() => setAuditNode(triplet)}
                              className="flex items-center gap-2 text-xs font-mono bg-white border border-slate-100 p-2.5 rounded-lg shadow-sm cursor-pointer hover:border-blue-300 hover:shadow-md transition-all group"
                            >
                              <span className="px-2 py-1 bg-blue-50 text-blue-700 rounded font-semibold border border-blue-100 max-w-[150px] truncate group-hover:bg-blue-100">{triplet.subject}</span>
                              <span className="text-slate-400 font-bold group-hover:text-blue-500">→</span>
                              <span className="px-2 py-1 bg-slate-100 text-slate-600 rounded font-medium border border-slate-200 uppercase tracking-tight group-hover:bg-slate-200">{triplet.predicate}</span>
                              <span className="text-slate-400 font-bold group-hover:text-purple-500">→</span>
                              <span className="px-2 py-1 bg-purple-50 text-purple-700 rounded font-semibold border border-purple-100 max-w-[200px] truncate group-hover:bg-purple-100">{triplet.object}</span>
                              
                              {triplet.source && (
                                <span className="ml-auto flex items-center gap-1 text-[10px] text-blue-500 font-bold bg-blue-50 px-2 py-1 rounded">
                                  <Activity size={10} /> View Grounding
                                </span>
                              )}
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            ))}
            
            {loading && (
              <div className="flex flex-col gap-3 ml-6 max-w-[80%]">
                <div className="flex gap-2 items-center text-sm font-medium text-slate-500 bg-white border border-slate-200 py-3 px-5 rounded-full shadow-sm w-fit">
                  <div className="w-4 h-4 border-2 border-blue-600 border-t-transparent rounded-full animate-spin"></div>
                  Executing Multi-Agent Graph Traversal...
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Input Area */}
        <div className="bg-white border-t border-slate-200 p-6 z-20 shadow-[0_-4px_24px_rgba(0,0,0,0.02)]">
          <div className="max-w-4xl mx-auto">
            {mode === "Gemini demo" && (
              <label className="mb-3 flex items-start gap-2 text-xs text-slate-600">
                <input type="checkbox" className="accent-blue-600" checked={useGemini}
                  disabled={loading} onChange={e => setUseGemini(e.target.checked)} />
                <span><strong>Use Gemini</strong> · Send this question and retrieved evidence to Google. Uncheck for PDF excerpts only.</span>
              </label>
            )}
            <form onSubmit={handleQuery} className="relative flex items-center">
              <input
                type="text" maxLength={500}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Ask about your documents…"
                className="w-full bg-slate-50 border border-slate-300 rounded-xl pl-6 pr-32 py-4 text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-shadow text-base shadow-inner"
                disabled={loading}
              />
              <button
                type="submit"
                disabled={loading || isUploading || !query.trim() || (hosted && !documents.length)}
                className="absolute right-2 top-2 bottom-2 bg-blue-600 text-white px-6 rounded-lg font-semibold hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
              >
                Execute
              </button>
            </form>
            <p className="text-center text-xs text-slate-400 mt-3 font-medium">{hosted ? "Check answers against the source PDFs. Use sample documents only." : "Adaptive GraphRAG"}</p>
          </div>
        </div>

        {/* Audit Trail Modal */}
        {auditNode && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-sm animate-in fade-in duration-200">
            <div className="bg-white w-[600px] max-w-[96%] rounded-2xl shadow-2xl border border-slate-200 overflow-hidden flex flex-col">
              <div className="bg-slate-900 p-4 flex justify-between items-center text-white">
                <h3 className="font-bold flex items-center gap-2">
                  <ShieldCheck size={18} className="text-emerald-400" />
                  Audit Trail Grounding
                </h3>
                <button onClick={() => setAuditNode(null)} className="text-slate-400 hover:text-white transition-colors text-xl font-bold">&times;</button>
              </div>
              <div className="p-6 space-y-6">
                <div>
                  <h4 className="text-xs font-bold text-slate-400 uppercase tracking-wider mb-2">Extracted Graph Node</h4>
                  <div className="flex items-center gap-2 text-sm font-mono bg-slate-50 border border-slate-200 p-3 rounded-lg">
                    <span className="px-2 py-1 bg-blue-100 text-blue-800 rounded font-bold">{auditNode.subject}</span>
                    <span className="text-slate-400">→</span>
                    <span className="px-2 py-1 bg-slate-200 text-slate-700 rounded font-bold uppercase">{auditNode.predicate}</span>
                    <span className="text-slate-400">→</span>
                    <span className="px-2 py-1 bg-purple-100 text-purple-800 rounded font-bold">{auditNode.object}</span>
                  </div>
                </div>

                <div>
                  <h4 className="text-xs font-bold text-slate-400 uppercase tracking-wider mb-2">Document source</h4>
                  <div className="bg-emerald-50 border border-emerald-100 rounded-lg p-4">
                    <div className="flex items-center justify-between mb-3">
                      <span className="font-mono text-xs font-bold text-emerald-800">SOURCE FILE:</span>
                      <span className="bg-emerald-200 text-emerald-900 text-[10px] px-2 py-0.5 rounded font-bold">{auditNode.source || "System Inference"}</span>
                    </div>
                    <p className="text-sm text-emerald-900/80 font-medium italic border-l-2 border-emerald-300 pl-3">
                      This relationship was extracted from the source text. Check the original document before relying on it.
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

      </main>

    </div>
  );
}
