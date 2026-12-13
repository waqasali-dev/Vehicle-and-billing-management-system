import React, { useState, useEffect, useRef } from 'react';
import { useAuth } from '../context/AuthContext';
import Sidebar from './Sidebar';
import MarkdownRenderer from './MarkdownRenderer';
import { API_BASE_URL } from '../config/api';
import './css/AIChatReports.css';

export default function AIChatReports() {
    const { user, token, isAdmin, isStaff } = useAuth();
    const [isSidebarOpen, setIsSidebarOpen] = useState(false);
    const [promptInput, setPromptInput] = useState('');
    const [messages, setMessages] = useState([]);
    const [isLoading, setIsLoading] = useState(false);
    const [statusMessage, setStatusMessage] = useState('');
    const [suggestions, setSuggestions] = useState([]);
    const [copiedIndex, setCopiedIndex] = useState(null);

    const chatEndRef = useRef(null);
    const textareaRef = useRef(null);
    const isMountedRef = useRef(true);
    const chatAbortControllerRef = useRef(null);
    const sessionEpochRef = useRef(0);
    const copyTimerRef = useRef(null);

    const canAccessSuggestions = Boolean(user) && !isStaff;

    useEffect(() => {
        isMountedRef.current = true;
        return () => {
            isMountedRef.current = false;
            sessionEpochRef.current += 1;
            if (chatAbortControllerRef.current) {
                chatAbortControllerRef.current.abort();
            }
            if (copyTimerRef.current) {
                clearTimeout(copyTimerRef.current);
            }
        };
    }, []);

    // Fetch role-tailored suggestion chips for Admin and Owner accounts
    useEffect(() => {
        if (!canAccessSuggestions) {
            setSuggestions([]);
            return;
        }

        const controller = new AbortController();
        const fetchSuggestions = async () => {
            try {
                const savedToken = token || localStorage.getItem('garage_auth_token');
                const reqHeaders = {};
                if (savedToken) {
                    reqHeaders['Authorization'] = `Bearer ${savedToken}`;
                }

                const res = await fetch(`${API_BASE_URL}/ai/suggestions`, {
                    headers: reqHeaders,
                    signal: controller.signal,
                });
                if (res.ok && isMountedRef.current && !controller.signal.aborted) {
                    const data = await res.json();
                    if (isMountedRef.current && !controller.signal.aborted) {
                        setSuggestions(data.suggestions || []);
                    }
                }
            } catch (err) {
                if (err.name !== 'AbortError') {
                    console.warn('Could not load AI suggestions:', err);
                }
            }
        };

        fetchSuggestions();
        return () => controller.abort();
    }, [user, token, canAccessSuggestions]);

    // Auto-scroll chat to bottom
    useEffect(() => {
        chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }, [messages, isLoading, statusMessage]);

    // Send AI Prompt
    const handleSendMessage = async (textToSend) => {
        const queryText = (textToSend || promptInput).trim();
        if (!queryText || isLoading) return;

        if (chatAbortControllerRef.current) {
            chatAbortControllerRef.current.abort();
        }
        const controller = new AbortController();
        chatAbortControllerRef.current = controller;
        const requestEpoch = sessionEpochRef.current;

        const userMsg = {
            id: 'msg_user_' + Date.now(),
            role: 'user',
            content: queryText,
            timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        };

        const chatHistory = messages.map((m) => ({
            role: m.role === 'assistant' ? 'assistant' : 'user',
            content: m.content,
        }));

        setMessages((prev) => [...prev, userMsg]);
        setPromptInput('');
        setIsLoading(true);
        setStatusMessage('Precision AI is analyzing your inquiry...');

        if (textareaRef.current) {
            textareaRef.current.style.height = 'auto';
        }

        try {
            const savedToken = token || localStorage.getItem('garage_auth_token');

            const reqHeaders = {
                'Content-Type': 'application/json',
            };
            if (savedToken) {
                reqHeaders['Authorization'] = `Bearer ${savedToken}`;
            }

            const response = await fetch(`${API_BASE_URL}/ai/chat`, {
                method: 'POST',
                headers: reqHeaders,
                body: JSON.stringify({
                    prompt: queryText,
                    chatHistory,
                }),
                signal: controller.signal,
            });

            if (!response.ok) {
                const errData = await response.json().catch(() => ({}));
                throw new Error(errData.error || `HTTP ${response.status}: Failed to process AI inquiry.`);
            }

            const data = await response.json();
            if (!isMountedRef.current || controller.signal.aborted || sessionEpochRef.current !== requestEpoch) {
                return;
            }

            // Sanitize response to guarantee pure Markdown without raw JSON wrappers
            const rawContent = data.answer || 'Completed inquiry.';
            let cleanContent = rawContent;
            if (typeof rawContent === 'string' && rawContent.trim().startsWith('{') && (rawContent.includes('"role"') || rawContent.includes('"answer"') || rawContent.includes('"reasoning"'))) {
                try {
                    const parsed = JSON.parse(rawContent.trim());
                    if (parsed && typeof parsed.answer === 'string') cleanContent = parsed.answer.trim();
                    else if (parsed && typeof parsed.content === 'string') cleanContent = parsed.content.trim();
                } catch (_) {
                    const match = rawContent.match(/"answer"\s*:\s*"([\s\S]*)"\s*\}?\s*$/);
                    if (match) {
                        cleanContent = match[1]
                            .replace(/\\n/g, '\n')
                            .replace(/\\r/g, '')
                            .replace(/\\t/g, '\t')
                            .replace(/\\"/g, '"')
                            .trim();
                    }
                }
            }

            const aiMsg = {
                id: 'msg_ai_' + Date.now(),
                role: 'assistant',
                content: cleanContent,
                isSevere: Boolean(data.isSevere),
                timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
            };

            setMessages((prev) => [...prev, aiMsg]);
        } catch (err) {
            if (err.name === 'AbortError' || !isMountedRef.current || sessionEpochRef.current !== requestEpoch) {
                return;
            }
            const errorMsg = {
                id: 'msg_err_' + Date.now(),
                role: 'assistant',
                content: `**Error**: ${err.message || 'An unexpected error occurred while communicating with the AI assistant.'}`,
                isSevere: false,
                timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
            };
            setMessages((prev) => [...prev, errorMsg]);
        } finally {
            if (isMountedRef.current && sessionEpochRef.current === requestEpoch) {
                setIsLoading(false);
                setStatusMessage('');
            }
            if (chatAbortControllerRef.current === controller) {
                chatAbortControllerRef.current = null;
            }
        }
    };

    const handleKeyDown = (e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            handleSendMessage();
        }
    };

    const handleTextareaInput = (e) => {
        setPromptInput(e.target.value);
        e.target.style.height = 'auto';
        e.target.style.height = `${Math.min(e.target.scrollHeight, 160)}px`;
    };

    const handleCopyContent = async (text, idx) => {
        if (!text) return;
        try {
            if (navigator?.clipboard?.writeText) {
                await navigator.clipboard.writeText(text);
            } else {
                const textArea = document.createElement('textarea');
                textArea.value = text;
                textArea.style.position = 'fixed';
                textArea.style.left = '-999999px';
                textArea.style.top = '-999999px';
                document.body.appendChild(textArea);
                textArea.focus();
                textArea.select();
                const successful = document.execCommand('copy');
                document.body.removeChild(textArea);
                if (!successful) throw new Error('Copy command failed');
            }
            setCopiedIndex(idx);
            if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
            copyTimerRef.current = setTimeout(() => {
                if (isMountedRef.current) setCopiedIndex(null);
            }, 2500);
        } catch (err) {
            console.warn('Failed to copy content to clipboard:', err);
        }
    };

    const handleClearChat = () => {
        if (window.confirm('Are you sure you want to clear this conversation history?')) {
            sessionEpochRef.current += 1;
            if (chatAbortControllerRef.current) {
                chatAbortControllerRef.current.abort();
                chatAbortControllerRef.current = null;
            }
            setMessages([]);
            setIsLoading(false);
            setStatusMessage('');
        }
    };

    // If staff somehow arrives on this page
    if (isStaff) {
        return (
            <div className="ai-chat-layout">
                <Sidebar isOpen={isSidebarOpen} onClose={() => setIsSidebarOpen(false)} />
                <div className="ai-chat-wrapper">
                    <div className="staff-blocked-card">
                        <span className="material-symbols-outlined blocked-icon">
                            lock_person
                        </span>
                        <h2>Not available for staff accounts</h2>
                        <p>Reports are limited to garage admins and car owners. Ask an admin if you need a figure.</p>
                    </div>
                </div>
            </div>
        );
    }

    return (
        <div className="ai-chat-layout">
            <Sidebar isOpen={isSidebarOpen} onClose={() => setIsSidebarOpen(false)} />

            <div className="ai-chat-wrapper">
                {/* Header Bar */}
                <header className="ai-chat-header">
                    <div className="ai-header-left">
                        <button
                            className="mobile-menu-btn"
                            onClick={() => setIsSidebarOpen(true)}
                            aria-label="Open Menu"
                        >
                            <span className="material-symbols-outlined">menu</span>
                        </button>

                        <div className="ai-brand-badge">
                            <span className="material-symbols-outlined ai-brand-icon">auto_awesome</span>
                            <div className="ai-brand-text">
                                <h1>{isAdmin ? 'Reports' : 'Car advisor'}</h1>
                                <span className="ai-brand-sub">
                                    {isAdmin
                                        ? 'Ask about jobs, revenue, stock and staff in plain language'
                                        : `Questions about your cars and service history · ${user?.owner_id || 'Owner'}`}
                                </span>
                            </div>
                        </div>
                    </div>

                    <div className="ai-header-actions">
                        <div className="ai-status-indicator online">
                            <span className="status-dot"></span>
                            <span className="status-label font-mono">Online</span>
                        </div>

                        {messages.length > 0 && (
                            <button
                                type="button"
                                className="ai-clear-btn"
                                onClick={handleClearChat}
                                title="Clear conversation"
                            >
                                <span className="material-symbols-outlined">delete_sweep</span>
                                <span>Clear</span>
                            </button>
                        )}
                    </div>
                </header>

                {/* Main Chat Content Area */}
                <main className="ai-chat-main">
                    <div className="ai-chat-container">
                        {/* Initial Welcome Hero Card when chat is empty */}
                        {messages.length === 0 && (
                            <div className="ai-welcome-card">
                                <div className="welcome-glow-icon">
                                    <span className="material-symbols-outlined">psychology</span>
                                </div>
                                <h2>
                                    {isAdmin
                                        ? 'What do you want to know?'
                                        : `Hello, ${user?.name || user?.full_name || 'there'}`}
                                </h2>
                                <p className="welcome-desc">
                                    {isAdmin
                                        ? 'Answers come from your live garage records: work orders, invoices, inventory, schedules and staff.'
                                        : 'Ask about your registered cars, past repairs, parts replaced and invoices.'}
                                </p>

                                <div className="welcome-security-pill">
                                    <span className="material-symbols-outlined">
                                        verified_user
                                    </span>
                                    <span>
                                        {isAdmin
                                            ? 'Admin scope: every table in this garage'
                                            : `Limited to your own account (${user?.owner_id || 'owner'})`}
                                    </span>
                                </div>

                                {/* Preset Suggestions Grid - Available for both Admin and Owner */}
                                {suggestions.length > 0 && (
                                    <div className="welcome-suggestions-section">
                                        <span className="suggestions-title">Try one of these</span>
                                        <div className="suggestions-grid">
                                            {suggestions.map((item, idx) => (
                                                <button
                                                    key={idx}
                                                    type="button"
                                                    className="suggestion-chip-btn"
                                                    onClick={() => handleSendMessage(item.prompt)}
                                                >
                                                    <span className="suggestion-label">{item.label}</span>
                                                    <span className="suggestion-prompt-preview">{item.prompt}</span>
                                                </button>
                                            ))}
                                        </div>
                                    </div>
                                )}
                            </div>
                        )}

                        {/* Message Stream */}
                        <div className="ai-messages-list">
                            {messages.map((msg, idx) => (
                                <div key={msg.id || idx} className={`ai-message-row ${msg.role}`}>
                                    <div className="message-avatar">
                                        {msg.role === 'user' ? (
                                            <span className="material-symbols-outlined">person</span>
                                        ) : (
                                            <span className="material-symbols-outlined">auto_awesome</span>
                                        )}
                                    </div>

                                    <div className="message-content-wrapper">
                                        <div className="message-meta-header">
                                            <span className="sender-name">
                                                {msg.role === 'user'
                                                    ? 'You'
                                                    : 'Assistant'}
                                            </span>
                                            <span className="message-time font-mono">{msg.timestamp}</span>

                                            {msg.isSevere && (
                                                <span className="severe-badge font-mono">
                                                    <span className="material-symbols-outlined">shield</span>
                                                    <span>Restricted</span>
                                                </span>
                                            )}
                                        </div>

                                        {/* Severe Policy Warning Alert Box if triggered */}
                                        {msg.isSevere && (
                                            <div className="severe-alert-banner">
                                                <span className="material-symbols-outlined severe-icon">
                                                    gpp_bad
                                                </span>
                                                <div className="severe-alert-txt">
                                                    <strong>Outside your access.</strong>
                                                    <span> This question asked for data this account cannot see, so the answer was limited.</span>
                                                </div>
                                            </div>
                                        )}

                                        {/* Formatted Markdown Body */}
                                        <div className="message-body">
                                            <MarkdownRenderer content={msg.content} />
                                        </div>

                                        {/* Message Actions */}
                                        {msg.role === 'assistant' && (
                                            <div className="message-action-row">
                                                <button
                                                    type="button"
                                                    className="msg-copy-btn"
                                                    onClick={() => handleCopyContent(msg.content, idx)}
                                                    title="Copy answer"
                                                >
                                                    <span className="material-symbols-outlined">
                                                        {copiedIndex === idx ? 'check' : 'content_copy'}
                                                    </span>
                                                    <span>{copiedIndex === idx ? 'Copied' : 'Copy'}</span>
                                                </button>
                                            </div>
                                        )}
                                    </div>
                                </div>
                            ))}

                            {/* Loading Indicator with Live Status */}
                            {isLoading && (
                                <div className="ai-message-row assistant is-loading-row">
                                    <div className="message-avatar">
                                        <span className="material-symbols-outlined spinning-icon">sync</span>
                                    </div>
                                    <div className="message-content-wrapper">
                                        <div className="message-meta-header">
                                            <span className="sender-name">Assistant</span>
                                            <span className="status-live-tag font-mono">Working</span>
                                        </div>
                                        <div className="loading-speech-bubble">
                                            <div className="typing-dots">
                                                <span></span>
                                                <span></span>
                                                <span></span>
                                            </div>
                                            <span className="status-live-text">{statusMessage || 'Reading your records…'}</span>
                                        </div>
                                    </div>
                                </div>
                            )}

                            <div ref={chatEndRef} />
                        </div>
                    </div>
                </main>

                {/* Bottom Interactive Query Input */}
                <footer className="ai-chat-input-footer">
                    <div className="input-container-inner">
                        <div className="input-box-wrapper">
                            <textarea
                                ref={textareaRef}
                                className="ai-prompt-textarea"
                                placeholder={
                                    isAdmin
                                        ? "Ask about revenue, stock, jobs, staff or vehicles"
                                        : "Ask about your cars, repairs, parts or invoices"
                                }
                                rows={1}
                                value={promptInput}
                                onChange={handleTextareaInput}
                                onKeyDown={handleKeyDown}
                                disabled={isLoading}
                            />

                            <button
                                type="button"
                                className="ai-send-btn"
                                onClick={() => handleSendMessage()}
                                disabled={!promptInput.trim() || isLoading}
                                title="Send message (Enter)"
                            >
                                <span className="material-symbols-outlined">send</span>
                            </button>
                        </div>

                        <div className="input-footer-hints">
                            <span><kbd>Enter</kbd> to send, <kbd>Shift</kbd> + <kbd>Enter</kbd> for a new line</span>
                            <span>Answers respect your account permissions</span>
                        </div>
                    </div>
                </footer>
            </div>
        </div>
    );
}
