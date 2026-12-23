# Copied to Formula/cahoots.rb in bensonbjacob/homebrew-cahoots after each npm release.
# url and sha256 come from the published tarball: npm view @cahoots/cli dist.tarball
class Cahoots < Formula
  desc "Year-in-review cards from your Claude Code sessions and git history"
  homepage "https://github.com/bensonbjacob/cahoots"
  url "https://registry.npmjs.org/@cahoots/cli/-/cli-0.1.0.tgz"
  sha256 "fdfa63c99d4c0d17273051457255bce8c5df2aad71eaaab0be294682cfe8c50a"
  license "PolyForm-Noncommercial-1.0.0"

  depends_on "node"

  def install
    system "npm", "install", *std_npm_args
    bin.install_symlink libexec.glob("bin/*")
  end

  def caveats
    <<~EOS
      To look around first with invented data: cahoots sample
    EOS
  end

  test do
    ENV["CAHOOTS_HOME"] = testpath/"home"
    assert_match version.to_s, shell_output("#{bin}/cahoots --version")
  end
end
