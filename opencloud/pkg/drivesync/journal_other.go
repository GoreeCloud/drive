// SPDX-License-Identifier: Apache-2.0
//go:build !linux || !cgo

package drivesync

import "context"

type Journal struct{}

func InitJournal(context.Context, string, SyncProfile) (JournalStatus, error) {
	return JournalStatus{}, ErrJournal
}
func OpenJournal(context.Context, string) (*Journal, error)    { return nil, ErrJournal }
func (*Journal) Close()                                        {}
func (*Journal) Status(context.Context) (JournalStatus, error) { return JournalStatus{}, ErrJournal }
func (*Journal) ReadPlan(context.Context) (JournalPlan, error) { return JournalPlan{}, ErrJournal }
func (*Journal) AdmitBaseline(context.Context, string) (JournalStatus, error) {
	return JournalStatus{}, ErrJournal
}
func (*Journal) RecordPlan(context.Context, string) (JournalPlan, error) {
	return JournalPlan{}, ErrJournal
}

func (*Journal) ReadQueue(context.Context) (OperationQueue, error) { return OperationQueue{}, ErrQueue }
func (*Journal) QueuePlan(context.Context, string) (OperationQueue, error) {
	return OperationQueue{}, ErrQueue
}
func (*Journal) ReconcileQueue(context.Context, string) (OperationQueue, error) {
	return OperationQueue{}, ErrQueue
}

func (*Journal) RunDevelopmentDownload(context.Context, string, int) (OperationQueue, error) {
	return OperationQueue{}, ErrTransfer
}

func (*Journal) RunDevelopmentUpload(context.Context, string, int) (OperationQueue, error) {
	return OperationQueue{}, ErrUpload
}

func (*Journal) AdvanceBaseline(context.Context, string) (BatchSummary, error) {
	return BatchSummary{}, ErrBatch
}
func (*Journal) BatchHistory(context.Context) ([]BatchSummary, error) { return nil, ErrBatch }
func (*Journal) ReadBatch(context.Context, int) (CompletedBatch, error) {
	return CompletedBatch{}, ErrBatch
}

func (*Journal) DownloadProgress(context.Context) (DownloadProgress, error) {
	return DownloadProgress{}, ErrResume
}
func (*Journal) RunResumableDownload(context.Context, string, int) (OperationQueue, error) {
	return OperationQueue{}, ErrResume
}

func (*Journal) UploadProgress(context.Context) (UploadProgress, error) {
	return UploadProgress{}, ErrUpload
}
func (*Journal) ConfirmAcknowledgedUpload(context.Context, string, int) (OperationQueue, error) {
	return OperationQueue{}, ErrUpload
}
