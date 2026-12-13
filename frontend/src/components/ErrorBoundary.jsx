import React from 'react';
import './css/SystemScreens.css';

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
                <div className="sys-screen" role="alert">
                    <div className="sys-panel">
                        <span className="sys-mark is-danger"><span className="material-symbols-outlined">report</span></span>
                        <span className="sys-eyebrow">Something went wrong</span>
                        <h1 className="sys-title">This screen stopped working</h1>
                        <p className="sys-text">A part of the page hit an unexpected error. Your workshop records are saved on the server and have not been changed.</p>
                        {this.state.error && <pre className="sys-code">{this.state.error.toString()}</pre>}
                        <button type="button" className="primary-btn" onClick={this.handleReload}>
                            <span className="material-symbols-outlined">refresh</span>
                            Reload the app
                        </button>
                    </div>
                </div>
            );
        }

        return this.props.children;
    }
}

export default ErrorBoundary;
