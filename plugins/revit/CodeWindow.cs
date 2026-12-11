// A small window that asks for Noor's link code (Revit has no text prompt of its own).
using System.Windows;
using System.Windows.Controls;

namespace Noor.Link.Revit
{
    internal static class CodeWindow
    {
        /// <summary>The code typed or pasted, or null when cancelled.</summary>
        public static string? Ask()
        {
            var box = new TextBox { MinWidth = 380, Margin = new Thickness(0, 6, 0, 10) };
            var ok = new Button { Content = "Link", IsDefault = true, MinWidth = 80, Margin = new Thickness(0, 0, 8, 0) };
            var cancel = new Button { Content = "Cancel", IsCancel = true, MinWidth = 80 };
            var buttons = new StackPanel { Orientation = Orientation.Horizontal, HorizontalAlignment = HorizontalAlignment.Right };
            buttons.Children.Add(ok);
            buttons.Children.Add(cancel);
            var panel = new StackPanel { Margin = new Thickness(14) };
            panel.Children.Add(new TextBlock { Text = "Link code from Noor (Model panel > Live link):" });
            panel.Children.Add(box);
            panel.Children.Add(buttons);
            var w = new Window
            {
                Title = "Noor live link",
                Content = panel,
                SizeToContent = SizeToContent.WidthAndHeight,
                ResizeMode = ResizeMode.NoResize,
                WindowStartupLocation = WindowStartupLocation.CenterScreen,
                ShowInTaskbar = false,
            };
            ok.Click += (_, _) => { w.DialogResult = true; };
            w.Loaded += (_, _) => box.Focus();
            return w.ShowDialog() == true ? box.Text : null;
        }
    }
}
