package control

import (
	"math"
	"slices"
	"time"
)

// The radio describes the local radio environment. The snapshot's Path and
// SelfTest fields independently identify the route taken by the traffic.
type wifiReport struct {
	Source      string     `json:"source,omitempty"`
	Frequency   []int      `json:"frequency,omitempty"`
	RxRate      wifiMetric `json:"rxRate,omitzero"`
	SampleCount int        `json:"sampleCount"`
	FirstAt     time.Time  `json:"firstAt,omitzero"`
	LastAt      time.Time  `json:"lastAt,omitzero"`
	PHY         []string   `json:"phy,omitempty"`
	Band        []string   `json:"band,omitempty"`
	Channel     []int      `json:"channel,omitempty"`
	Width       []int      `json:"width,omitempty"`
	RSSI        wifiMetric `json:"rssi,omitzero"`
	Noise       wifiMetric `json:"noise,omitzero"`
	SNR         wifiMetric `json:"snr,omitzero"`
	TxRate      wifiMetric `json:"txRate,omitzero"`
}

type wifiMetric struct {
	Count int     `json:"count"`
	Min   float64 `json:"min"`
	Avg   float64 `json:"avg"`
	Max   float64 `json:"max"`
}

func (m *wifiMetric) add(value float64) {
	if m.Count == 0 {
		m.Min, m.Max = value, value
	}
	m.Count++
	m.Min = min(m.Min, value)
	m.Max = max(m.Max, value)
	m.Avg += (value - m.Avg) / float64(m.Count)
}

func observeValue[T comparable](values *[]T, value T) {
	var zero T
	if value != zero && !slices.Contains(*values, value) {
		*values = append(*values, value)
	}
}

// Preserve distinct categorical readings in observation order. CoreWLAN
// returns zero for unavailable signal, noise, and link rate. A measured SNR
// of zero, in contrast, is valid and its pointer distinguishes it from nil.
func summarizeWiFi(samples []wifiSample) *wifiReport {
	var r wifiReport
	for _, sample := range samples {
		w := sample.WiFi
		if w == nil {
			continue
		}
		availableRx := w.RxRate > 0 && !math.IsInf(w.RxRate, 1)
		availableRate := w.TxRate > 0 && !math.IsInf(w.TxRate, 1)
		if w.PHY == "" && w.Band == "" && w.Channel == 0 && w.Width == 0 &&
			w.RSSI == 0 && w.Noise == 0 && w.SNR == nil && !availableRate && !availableRx && w.Frequency == 0 {
			continue
		}
		if r.SampleCount == 0 {
			r.Source = w.Source
		} else if r.Source != w.Source {
			r.Source = "mixed"
		}
		r.SampleCount++
		if !sample.At.IsZero() && (r.FirstAt.IsZero() || sample.At.Before(r.FirstAt)) {
			r.FirstAt = sample.At
		}
		if sample.At.After(r.LastAt) {
			r.LastAt = sample.At
		}
		observeValue(&r.Frequency, w.Frequency)
		if availableRx {
			r.RxRate.add(w.RxRate)
		}
		observeValue(&r.PHY, w.PHY)
		observeValue(&r.Band, w.Band)
		observeValue(&r.Channel, w.Channel)
		observeValue(&r.Width, w.Width)
		if w.RSSI != 0 {
			r.RSSI.add(float64(w.RSSI))
		}
		if w.Noise != 0 {
			r.Noise.add(float64(w.Noise))
		}
		if w.SNR != nil {
			r.SNR.add(float64(*w.SNR))
		}
		if availableRate {
			r.TxRate.add(w.TxRate)
		}
	}
	if r.SampleCount == 0 {
		return nil
	}
	return &r
}
