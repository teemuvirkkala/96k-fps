// Fixed-width signed centimetre rows. The type fixes the profile for a batch:
// [x,y,r] cylinder, [x,y,rx,ry] ellipse, [x,y,r,r,wall] sleeve.
pub(crate) struct Extrusion<const W: usize, const N: usize> {
    rows: [[f32; W]; N],
    z: [f32; 2],
    segments: i32,
    material: i32,
}

impl<const W: usize, const N: usize> Extrusion<W, N> {
    pub(crate) const fn new(data: [[i16; W]; N], z: [i16; 2], segments: i32, material: i32) -> Self {
        assert!(W >= 3 && W <= 5 && N > 0 && z[0] < z[1]);
        assert!(segments >= 3 && segments < crate::PROFILE_POINTS as i32); // reserve the UV seam
        assert!((material as usize) < crate::NMAT && material != 6);
        let mut rows = [[0.; W]; N];
        let mut i = 0;
        while i < N {
            let row = data[i];
            assert!(row[2] > 0 && (W == 3 || row[3] > 0));
            assert!(W != 5 || (row[2] == row[3] && row[4] > 0));
            let mut j = 0;
            while j < W {
                rows[i][j] = row[j] as f32 / 100.;
                j += 1;
            }
            i += 1;
        }
        let result = Self { rows, z: [z[0] as f32 / 100., z[1] as f32 / 100.], segments, material };
        super::check(result.vertices(), crate::MAX_VERTICES);
        result
    }

    pub(crate) const fn vertices(&self) -> usize {
        N * self.segments as usize * if W == 5 { 12 } else { 6 }
    }

    #[inline(always)]
    pub(crate) fn emit(&self, state: &mut crate::State, origin_z: f32) {
        use crate::PI;
        super::check(self.vertices(), crate::MAX_VERTICES - state.mesh.nv);
        let (n, m) = (self.segments, self.material);
        let (z0, z1) = (origin_z + self.z[0], origin_z + self.z[1]);
        for p in &self.rows {
            let (x, y, r) = (p[0], p[1], p[2]);
            let rx = if W == 5 { r + p[4] } else { r };
            let ry = if W == 4 { p[3] } else { rx };
            state.mesh.np = 0;
            state.arc(x, y, rx, ry, PI / 2., PI * 2.5, n, m, -1.);
            state.sweep(z0, z1, 0.);
            if W == 5 {
                state.annulus(x, y, r, rx, z1, m, n);
            }
        }
    }
}

// Same batch interface as Placement. The host sorts endpoints and supplies
// centres in sweep coordinates. Only transverse bundles need a rotation.
#[allow(dead_code)]
pub(crate) struct Pipes<const N: usize, const ACROSS: bool>(pub(crate) Extrusion<3, N>);

#[allow(dead_code)]
impl<const N: usize, const ACROSS: bool> Pipes<N, ACROSS> {
    pub(crate) const fn vertices(&self) -> usize {
        self.0.vertices()
    }

    pub(crate) fn emit(&self, state: &mut crate::State) {
        let start = state.mesh.nv;
        self.0.emit(state, 0.);
        if ACROSS {
            for v in &mut state.mesh.verts[start..state.mesh.nv] {
                (v[0], v[2]) = (v[2], -v[0]);
                (v[3], v[5]) = (v[5], -v[3]);
            }
        }
    }
}
