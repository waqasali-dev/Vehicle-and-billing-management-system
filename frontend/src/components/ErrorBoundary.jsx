import React from 'react';

export class ErrorBoundary extends React.Component {
    constructor(props) {
        super(props);
        this.state = { hasError: false, error: null, errorInfo: null };
    }

    static getDerivedStateFromError(error) {
        return { hasError: true, error };
    }

    componentDidCatch(error, errorInfo) {
        console.error("ErrorBoundary caught an unhandled error:", error, errorInfo);
        this.setState({ errorInfo });
    }

    handleReload = () => {
        window.location.reload();
    };

    render() {
        if (this.state.hasError) {
            return (
                <div style={{
                    minHeight: '100vh',
                    backgroundColor: '#F4F1EC',
                    color: '#1D221F',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    justifyContent: 'center',
                    padding: '24px',
                    fontFamily: 'var(--font-sans)',
                }}>
                    <div style={{
                        maxWidth: '520px',
                        width: '100%',
                        backgroundColor: '#FFFFFF',
                        border: '1px solid rgba(29, 34, 31, 0.10)',
                        borderRadius: '12px',
                        padding: '32px',
                        textAlign: 'center',
                        boxShadow: '0 20px 25px -5px rgba(29, 34, 31, 0.14)',
                    }}>
                        <div style={{
                            fontSize: '48px',
                            marginBottom: '16px',
                        }}>
                            ⚙️
                        </div>
                        <h2 style={{
                            fontSize: '20px',
                            fontWeight: '700',
                            color: '#B61616',
                            marginBottom: '12px',
                        }}>
                            Application Error Occurred
                        </h2>
                        <p style={{
                            fontSize: '14px',
                            color: '#5E645D',
                            lineHeight: '1.6',
                            marginBottom: '24px',
                        }}>
                            A component encountered an unexpected error. Your data in the workshop database is safe.
                        </p>
                        {this.state.error && (
                            <div style={{
                                backgroundColor: 'rgba(227, 28, 28, 0.09)',
                                border: '1px solid rgba(204, 25, 25, 0.36)',
                                borderRadius: '6px',
                                padding: '12px',
                                fontSize: '12px',
                                color: '#B61616',
                                fontFamily: "var(--font-mono)",
                                textAlign: 'left',
                                marginBottom: '24px',
                                wordBreak: 'break-word',
                            }}>
                                {this.state.error.toString()}
                            </div>
                        )}
                        <button
                            onClick={this.handleReload}
                            style={{
                                backgroundColor: '#2E5B44',
                                color: '#FFFFFF',
                                border: 'none',
                                padding: '10px 24px',
                                borderRadius: '8px',
                                fontWeight: '600',
                                fontSize: '14px',
                                cursor: 'pointer',
                                transition: 'all 0.2s ease',
                            }}
                            onMouseOver={(e) => (e.currentTarget.style.backgroundColor = '#244A37')}
                            onMouseOut={(e) => (e.currentTarget.style.backgroundColor = '#2E5B44')}
                        >
                            Reload Application
                        </button>
                    </div>
                </div>
            );
        }

        return this.props.children;
    }
}

export default ErrorBoundary;
